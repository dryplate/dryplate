import { type Format, sniff } from "./codec";
import { decodedAsSrgb } from "./heic";
import { concat, jpegSegments, pngChunk, pngChunks } from "./metadata";
import type { Op } from "./types";

// Colour profiles are carried across re-encodes: the codecs pass pixel values through untouched,
// so a Display P3 photo saved without its profile would be read as sRGB and look washed out.

const ascii = (b: Uint8Array, i: number, n: number) =>
	String.fromCharCode(...b.subarray(i, i + n));
const u32le = (n: number) => [
	n & 255,
	(n >> 8) & 255,
	(n >> 16) & 255,
	n >>> 24,
];

async function zlib(
	b: Uint8Array<ArrayBuffer>,
	stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> {
	const piped = new Blob([b]).stream().pipeThrough(stream);
	return new Uint8Array(await new Response(piped).arrayBuffer());
}

function jpegProfile(b: Uint8Array): Uint8Array | undefined {
	// A profile over 64 KB spans several APP2 segments, numbered from 1.
	const parts: Uint8Array[] = [];
	for (const { marker, payload } of jpegSegments(b))
		if (marker === 0xe2 && ascii(payload, 0, 11) === "ICC_PROFILE")
			parts[(payload[12] as number) - 1] = payload.subarray(14);
	return parts.length ? concat(parts.filter(Boolean)) : undefined;
}

async function pngProfile(b: Uint8Array): Promise<Uint8Array | undefined> {
	for (const { type, data } of pngChunks(b)) {
		if (type === "IDAT") break;
		if (type === "iCCP")
			return zlib(
				data.slice(data.indexOf(0) + 2),
				new DecompressionStream("deflate"),
			);
	}
	return undefined;
}

function webpProfile(b: Uint8Array): Uint8Array | undefined {
	const view = new DataView(b.buffer, b.byteOffset, b.length);
	for (let i = 12; i + 8 <= b.length; ) {
		const size = view.getUint32(i + 4, true);
		if (ascii(b, i, 4) === "ICCP") return b.subarray(i + 8, i + 8 + size);
		i += 8 + size + (size % 2);
	}
	return undefined;
}

// HEIC and AVIF keep it in a `colr` box; an nclx box there just names a colour space and has no profile.
function isoProfile(b: Uint8Array): Uint8Array | undefined {
	const text = new TextDecoder("latin1").decode(b);
	const at = Math.max(text.indexOf("colrprof"), text.indexOf("colrrICC"));
	if (at < 4) return undefined;
	const size = new DataView(b.buffer, b.byteOffset).getUint32(at - 4);
	return b.subarray(at + 8, at - 4 + size);
}

export async function readProfile(
	b: Uint8Array,
): Promise<Uint8Array | undefined> {
	const format = sniff(b);
	const icc =
		format === "jpeg"
			? jpegProfile(b)
			: format === "png"
				? await pngProfile(b)
				: format === "webp"
					? webpProfile(b)
					: isoProfile(b);
	// Our output is always RGB, so a CMYK or grey profile would be wrong on it.
	return icc && ascii(icc, 16, 4) === "RGB " ? icc : undefined;
}

function jpegWithProfile(b: Uint8Array, icc: Uint8Array) {
	const MAX = 65519; // segment limit minus the 16-byte header
	const count = Math.ceil(icc.length / MAX);
	const segs: Uint8Array[] = [];
	for (let n = 0; n < count; n++) {
		const part = icc.subarray(n * MAX, (n + 1) * MAX);
		const len = part.length + 16;
		segs.push(
			new Uint8Array([0xff, 0xe2, len >> 8, len & 255]),
			new TextEncoder().encode("ICC_PROFILE\0"),
			new Uint8Array([n + 1, count]),
			part,
		);
	}
	// After JFIF, which some readers need first.
	const at =
		b[3] === 0xe0 ? 4 + (((b[4] as number) << 8) | (b[5] as number)) : 2;
	return concat([b.subarray(0, at), ...segs, b.subarray(at)]);
}

async function pngWithProfile(b: Uint8Array, icc: Uint8Array<ArrayBuffer>) {
	const packed = await zlib(icc, new CompressionStream("deflate"));
	const name = new TextEncoder().encode("ICC\0\0");
	const chunk = pngChunk("iCCP", concat([name, packed]));
	const ihdrEnd = 8 + 12 + 13;
	return concat([b.subarray(0, ihdrEnd), chunk, b.subarray(ihdrEnd)]);
}

function webpWithProfile(b: Uint8Array, icc: Uint8Array) {
	const tag = (s: string) => new TextEncoder().encode(s);
	const iccp = concat([
		tag("ICCP"),
		new Uint8Array(u32le(icc.length)),
		icc,
		new Uint8Array(icc.length % 2),
	]);
	let head: Uint8Array;
	let rest: Uint8Array;
	if (ascii(b, 12, 4) === "VP8X") {
		head = b.slice(12, 30);
		head[8] = (head[8] as number) | 0x20;
		rest = b.subarray(30);
	} else {
		// A simple WebP has to become the extended form to hold a profile.
		const view = new DataView(b.buffer, b.byteOffset, b.length);
		const lossless = ascii(b, 12, 4) === "VP8L";
		const bits = lossless ? view.getUint32(21, true) : 0;
		const w = lossless
			? (bits & 0x3fff) + 1
			: view.getUint16(26, true) & 0x3fff;
		const h = lossless
			? ((bits >>> 14) & 0x3fff) + 1
			: view.getUint16(28, true) & 0x3fff;
		const alpha = lossless && (bits >>> 28) & 1 ? 0x10 : 0;
		head = concat([
			tag("VP8X"),
			new Uint8Array(u32le(10)),
			new Uint8Array([0x20 | alpha, 0, 0, 0]),
			new Uint8Array(u32le(w - 1)).subarray(0, 3),
			new Uint8Array(u32le(h - 1)).subarray(0, 3),
		]);
		rest = b.subarray(12);
	}
	const size = 4 + head.length + iccp.length + rest.length;
	return concat([
		tag("RIFF"),
		new Uint8Array(u32le(size)),
		tag("WEBP"),
		head,
		iccp,
		rest,
	]);
}

// ISO-BMFF boxes (AVIF): [start, end) of each child box between `from` and `to`.
function* boxes(b: Uint8Array, from: number, to: number) {
	const v = new DataView(b.buffer, b.byteOffset, b.length);
	for (let at = from; at + 8 <= to; ) {
		const size = v.getUint32(at);
		if (size < 8 || at + size > to) throw new Error("Unsupported box size");
		yield { type: ascii(b, at + 4, 4), start: at, end: at + size };
		at += size;
	}
}

function child(b: Uint8Array, from: number, to: number, type: string) {
	for (const x of boxes(b, from, to)) if (x.type === type) return x;
	throw new Error(`No ${type} box`);
}

// AVIF keeps the profile as a `colr` property box: add one to `ipco`, link it to the primary item in `ipma`,
// grow the boxes around them, and move every `iloc` file offset that points past the insert (the image data in `mdat`).
function avifWithProfile(src: Uint8Array, icc: Uint8Array) {
	const b = src.slice();
	const v = new DataView(b.buffer);
	const meta = child(b, 0, b.length, "meta");
	const kids = meta.start + 12; // full box: version and flags
	const pitm = child(b, kids, meta.end, "pitm");
	const primary = b[pitm.start + 8]
		? v.getUint32(pitm.start + 12)
		: v.getUint16(pitm.start + 12);
	const iprp = child(b, kids, meta.end, "iprp");
	const ipco = child(b, iprp.start + 8, iprp.end, "ipco");
	const ipma = child(b, iprp.start + 8, iprp.end, "ipma");
	const index = [...boxes(b, ipco.start + 8, ipco.end)].length + 1;

	// ipma: version, flags (bit 0: 15-bit indices), then per item its ID and the properties it uses.
	const ver = b[ipma.start + 8] as number;
	const wide = (b[ipma.start + 11] as number) & 1;
	if (!wide && index > 127) throw new Error("Too many properties");
	let at = ipma.start + 16;
	let tail = -1;
	for (let n = v.getUint32(ipma.start + 12); n > 0; n--) {
		const id = ver < 1 ? v.getUint16(at) : v.getUint32(at);
		at += ver < 1 ? 2 : 4;
		const count = b[at] as number;
		const end = at + 1 + count * (wide ? 2 : 1);
		if (id === primary) {
			if (count === 255) throw new Error("Too many associations");
			b[at] = count + 1;
			tail = end;
		}
		at = end;
	}
	if (tail < 0) throw new Error("Primary item has no properties");
	const assoc = wide
		? new Uint8Array([index >> 8, index & 255])
		: new Uint8Array([index]);

	const colr = concat([
		new Uint8Array([0, 0, 0, 0]),
		new TextEncoder().encode("colrprof"),
		icc,
	]);
	new DataView(colr.buffer).setUint32(0, colr.length);
	const grow = colr.length + assoc.length;
	const first = Math.min(ipco.end, tail);

	// iloc: offsets past the insert move by `grow`; idat-relative ones (construction method 1) stay.
	const iloc = child(b, kids, meta.end, "iloc");
	const iv = b[iloc.start + 8] as number;
	const sizes = v.getUint16(iloc.start + 12);
	const [offSize, lenSize, baseSize, idxSize] = [
		sizes >> 12,
		(sizes >> 8) & 15,
		(sizes >> 4) & 15,
		iv ? sizes & 15 : 0,
	];
	if (
		iv > 2 ||
		![offSize, baseSize].every((n) => n === 0 || n === 4 || n === 8)
	)
		throw new Error("Unsupported iloc layout");
	const get = (p: number, n: number) =>
		n === 8 ? Number(v.getBigUint64(p)) : n === 4 ? v.getUint32(p) : 0;
	const put = (p: number, n: number, x: number) =>
		n === 8
			? v.setBigUint64(p, BigInt(x))
			: n === 4
				? v.setUint32(p, x)
				: undefined;
	let p = iloc.start + 14;
	const items = iv < 2 ? v.getUint16(p) : v.getUint32(p);
	p += iv < 2 ? 2 : 4;
	for (let n = 0; n < items; n++) {
		p += iv < 2 ? 2 : 4;
		const method = iv ? v.getUint16(p) & 15 : 0;
		if (iv) p += 2;
		p += 2; // data reference index
		const basePos = p;
		const base = get(p, baseSize);
		p += baseSize;
		const extents = v.getUint16(p);
		p += 2;
		for (let e = 0; e < extents; e++) {
			p += idxSize;
			// An extent starts at base + offset, so either part alone can look like it sits before the insert.
			const off = get(p, offSize);
			if (method === 0 && offSize && base + off >= first)
				put(p, offSize, off + grow);
			p += offSize + lenSize;
		}
		if (method === 0 && !offSize && base >= first)
			put(basePos, baseSize, base + grow);
	}

	for (const box of [meta, iprp])
		v.setUint32(box.start, box.end - box.start + grow);
	v.setUint32(ipco.start, ipco.end - ipco.start + colr.length);
	v.setUint32(ipma.start, ipma.end - ipma.start + assoc.length);
	const cuts = [
		{ at: ipco.end, add: colr },
		{ at: tail, add: assoc },
	].sort((x, y) => x.at - y.at);
	return concat([
		b.subarray(0, cuts[0]?.at),
		cuts[0]?.add as Uint8Array,
		b.subarray(cuts[0]?.at, cuts[1]?.at),
		cuts[1]?.add as Uint8Array,
		b.subarray(cuts[1]?.at),
	]);
}

const writers: Partial<
	Record<
		Format,
		(
			b: Uint8Array,
			icc: Uint8Array<ArrayBuffer>,
		) => Uint8Array | Promise<Uint8Array>
	>
> = {
	jpeg: jpegWithProfile,
	png: pngWithProfile,
	webp: webpWithProfile,
	avif: avifWithProfile,
};

const same = (a: Uint8Array, b?: Uint8Array) =>
	!!b && a.length === b.length && a.every((v, i) => v === b[i]);

// The profile an op's output should carry, if any. Ask after decoding: only then is it known whether the browser
// already converted the pixels to sRGB. Merge inputs must all agree.
export async function profileOf(
	all: Uint8Array<ArrayBuffer>[],
): Promise<Uint8Array | undefined> {
	if (all.some(decodedAsSrgb)) return undefined;
	const [icc, ...others] = await Promise.all(all.map(readProfile)).catch(
		() => [],
	);
	return icc && others.every((p) => same(icc, p)) ? icc : undefined;
}

// Puts the profile into an encoded file that has none.
export async function addProfile(
	bytes: Uint8Array<ArrayBuffer>,
	icc: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
	const write = writers[sniff(bytes) as Format];
	// The image is already good, so a browser missing CompressionStream or an odd profile must not fail it.
	try {
		if (!write || (await readProfile(bytes))) return bytes;
		return (await write(bytes, icc.slice())) as Uint8Array<ArrayBuffer>;
	} catch {
		return bytes;
	}
}

// Wraps an op so its output carries the input's colour profile.
export const keepProfile =
	(op: Op): Op =>
	async (input, opts, all = [input]) => {
		const out = await op(input, opts, all);
		if (out.bytes === input || !writers[sniff(out.bytes) as Format]) return out;
		const icc = await profileOf(all);
		return icc ? { ...out, bytes: await addProfile(out.bytes, icc) } : out;
	};
