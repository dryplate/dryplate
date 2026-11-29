// Store-only zip: the entries are already compressed PNGs plus a few hundred bytes of text, so deflate would gain nothing.
let table: Uint32Array | undefined;
function crc32(b: Uint8Array): number {
	if (!table) {
		table = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			table[n] = c >>> 0;
		}
	}
	let c = 0xffffffff;
	for (const x of b) c = (table[(c ^ x) & 0xff] as number) ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

// Fixed date (1 Jan 1980, the format's earliest) so the same input gives the same bytes.
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

export function zipStore(
	files: { name: string; bytes: Uint8Array }[],
): Uint8Array<ArrayBuffer> {
	const enc = new TextEncoder();
	const entries = files.map((f) => ({
		...f,
		path: enc.encode(f.name),
		crc: crc32(f.bytes),
	}));
	const local = entries.reduce(
		(n, e) => n + 30 + e.path.length + e.bytes.length,
		0,
	);
	const central = entries.reduce((n, e) => n + 46 + e.path.length, 0);
	const out = new Uint8Array(local + central + 22);
	const v = new DataView(out.buffer);
	let at = 0;
	const offsets: number[] = [];
	// Fields shared by the local header (from +4) and the central one (from +6).
	const common = (o: number, e: (typeof entries)[number]) => {
		v.setUint16(o, 20, true); // version needed
		v.setUint16(o + 2, 0x0800, true); // names are UTF-8
		v.setUint16(o + 4, 0, true); // stored
		v.setUint16(o + 6, 0, true); // time
		v.setUint16(o + 8, DOS_DATE, true);
		v.setUint32(o + 10, e.crc, true);
		v.setUint32(o + 14, e.bytes.length, true);
		v.setUint32(o + 18, e.bytes.length, true);
		v.setUint16(o + 22, e.path.length, true);
	};
	for (const e of entries) {
		offsets.push(at);
		v.setUint32(at, 0x04034b50, true);
		common(at + 4, e);
		out.set(e.path, at + 30);
		out.set(e.bytes, at + 30 + e.path.length);
		at += 30 + e.path.length + e.bytes.length;
	}
	const start = at;
	entries.forEach((e, n) => {
		v.setUint32(at, 0x02014b50, true);
		v.setUint16(at + 4, 20, true); // version made by
		common(at + 6, e);
		v.setUint32(at + 42, offsets[n] as number, true);
		out.set(e.path, at + 46);
		at += 46 + e.path.length;
	});
	v.setUint32(at, 0x06054b50, true);
	v.setUint16(at + 8, entries.length, true);
	v.setUint16(at + 10, entries.length, true);
	v.setUint32(at + 12, at - start, true);
	v.setUint32(at + 16, start, true);
	return out;
}
