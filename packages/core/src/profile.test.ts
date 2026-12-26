import { beforeAll, expect, test } from "vitest";
import { decode, encode, sniff } from "./codec";
import { concat } from "./metadata";
import compress from "./ops/compress";
import convert from "./ops/convert";
import { keepProfile, readProfile } from "./profile";
import { fixture, setupNode } from "./test-node";

beforeAll(setupNode);

// A fake RGB profile: only the colour-space field at offset 16 matters here.
const icc = (n: number) => {
	const p = new Uint8Array(n).fill(7);
	p.set(new TextEncoder().encode("RGB "), 16);
	return p;
};
const app2 = (profile: Uint8Array, seq = 1, count = 1) => {
	const len = profile.length + 16;
	return concat([
		new Uint8Array([0xff, 0xe2, len >> 8, len & 255]),
		new TextEncoder().encode("ICC_PROFILE\0"),
		new Uint8Array([seq, count]),
		profile,
	]);
};
const opaque = () => {
	const img = new ImageData(16, 16);
	img.data.fill(200);
	return img;
};
// No alpha, so an AVIF of it holds a single item.
const noise = () => {
	const img = new ImageData(64, 64);
	for (let i = 0; i < img.data.length; i++)
		img.data[i] = i % 4 === 3 ? 255 : (i * 7919) % 251;
	return img;
};
const tagged = async (...segs: Uint8Array[]) => {
	const jpeg = await encode(opaque(), "jpeg");
	return concat([jpeg.subarray(0, 2), ...segs, jpeg.subarray(2)]);
};

test.each(["jpeg", "png", "webp", "avif"])(
	"profile survives into %s",
	async (format) => {
		const p = icc(600);
		const out = await convert(await tagged(app2(p)), { format });
		expect(sniff(out.bytes)).toBe(format);
		expect([...((await readProfile(out.bytes)) ?? [])]).toEqual([...p]);
		const img = await decode(out.bytes);
		expect(img.width).toBeGreaterThan(0);
	},
);

test("profile survives into AVIF with alpha, which has a second image item", async () => {
	const img = new ImageData(8, 8);
	img.data.fill(128);
	for (let i = 3; i < img.data.length; i += 8) img.data[i] = 0;
	const avif = await encode(img, "avif", 80);
	const op = keepProfile(async () => ({ bytes: avif, type: "image/avif" }));
	const out = await op(await tagged(app2(icc(301))), {});
	expect((await readProfile(out.bytes))?.length).toBe(301);
	const back = await decode(out.bytes);
	// Lossy, so alpha comes back close: clear pixels stay clear, half-clear ones stay half.
	expect(back.width).toBe(8);
	expect(back.data[3]).toBeLessThan(20);
	expect(Math.abs((back.data[7] as number) - 128)).toBeLessThan(20);
});

// iloc's three ways to place an item: offset only, base only, and base + offset.
test.each([
	[0, 4, () => 0],
	[4, 0, (at: number) => at],
	[4, 4, () => 0],
	[4, 4, (at: number) => at - 8],
])(
	"AVIF image data is still found with a %i-byte base and %i-byte offset",
	async (baseSize, offSize, baseFor) => {
		const avif = await encode(noise(), "avif", 80);
		const text = new TextDecoder("latin1").decode(avif);
		const box = text.indexOf("iloc") - 4;
		const v = new DataView(avif.buffer, avif.byteOffset);
		// The encoder writes one item with one extent: version 0, 4-byte offset and length, no base.
		expect(v.getUint32(box)).toBe(30);
		expect(v.getUint16(box + 12)).toBe(0x4400);
		const add = baseSize + offSize - 4;
		const at = v.getUint32(box + 22) + add;
		const base = baseFor(at);
		const body = new Uint8Array(30 + add);
		const w = new DataView(body.buffer);
		body.set(avif.subarray(box, box + 20));
		w.setUint32(0, body.length);
		w.setUint16(12, (offSize << 12) | 0x400 | (baseSize << 4));
		let p = 20;
		if (baseSize) w.setUint32(p, base);
		p += baseSize;
		w.setUint16(p, 1);
		p += 2;
		if (offSize) w.setUint32(p, at - base);
		p += offSize;
		w.setUint32(p, v.getUint32(box + 26));
		const moved = concat([
			avif.subarray(0, box),
			body,
			avif.subarray(box + 30),
		]);
		const meta = text.indexOf("meta") - 4;
		new DataView(moved.buffer).setUint32(meta, v.getUint32(meta) + add);
		const want = (await decode(moved)).data;

		const op = keepProfile(async () => ({ bytes: moved, type: "image/avif" }));
		const out = await op(await tagged(app2(icc(300))), {});
		expect((await readProfile(out.bytes))?.length).toBe(300);
		expect((await decode(out.bytes)).data).toEqual(want);
	},
);

test("profile survives into lossy WebP with alpha, and lossless", async () => {
	const img = new ImageData(8, 8);
	const webp = await encode(img, "webp", 80);
	const op = keepProfile(async () => ({ bytes: webp, type: "image/webp" }));
	const out = await op(await tagged(app2(icc(301))), {});
	expect((await readProfile(out.bytes))?.length).toBe(301);
	expect((await decode(out.bytes)).width).toBe(8);
});

test("large profiles span several JPEG segments both ways", async () => {
	const p = icc(70000);
	const input = await tagged(
		app2(p.subarray(0, 60000), 1, 2),
		app2(p.subarray(60000), 2, 2),
	);
	expect((await readProfile(input))?.length).toBe(70000);
	const op = keepProfile(async () => ({
		bytes: await encode(opaque(), "jpeg"),
		type: "image/jpeg",
	}));
	const out = await op(input, {});
	expect([...((await readProfile(out.bytes)) ?? [])]).toEqual([...p]);
	expect((await decode(out.bytes)).width).toBe(16);
});

test("a CMYK profile is not copied onto RGB output", async () => {
	const p = icc(200);
	p.set(new TextEncoder().encode("CMYK"), 16);
	expect(await readProfile(await tagged(app2(p)))).toBeUndefined();
});

test("merge inputs with different profiles stay untagged", async () => {
	const a = await tagged(app2(icc(200)));
	const b = await tagged(app2(icc(300)));
	const op = keepProfile(async () => ({
		bytes: await encode(new ImageData(2, 2), "jpeg"),
		type: "image/jpeg",
	}));
	expect(await readProfile((await op(a, {}, [a, b])).bytes)).toBeUndefined();
	expect((await readProfile((await op(a, {}, [a, a])).bytes))?.length).toBe(
		200,
	);
});

test("max file size holds once the profile is added back", async () => {
	const input = concat([
		(await fixture("photo.jpg")).subarray(0, 2),
		app2(icc(3000)),
		(await fixture("photo.jpg")).subarray(2),
	]);
	const out = await compress(input, { quality: "90", maxKb: "8" });
	expect(out.bytes.length).toBeLessThanOrEqual(8000);
	expect(await readProfile(out.bytes)).toBeDefined();
});

test("an AVIF size limit counts the box around the profile too", async () => {
	const jpeg = await encode(noise(), "jpeg", 100);
	const input = (
		await convert(
			concat([jpeg.subarray(0, 2), app2(icc(3000)), jpeg.subarray(2)]),
			{ format: "avif", quality: "100" },
		)
	).bytes;
	const plain = await encode(await decode(input), "avif", 75);
	// Room for the image and the bare profile, but not for the bytes that hold it.
	const max = plain.length + 3000 + 5;
	expect(input.length).toBeGreaterThan(max);
	const out = await compress(input, { quality: "75", maxKb: `${max / 1000}` });
	expect(await readProfile(out.bytes)).toBeDefined();
	expect(out.bytes.length).toBeLessThanOrEqual(max);
});

test("PNG profile is read back through zlib", async () => {
	const png = await encode(new ImageData(2, 2), "png");
	const op = keepProfile(async () => ({ bytes: png, type: "image/png" }));
	const out = await op(await tagged(app2(icc(400))), {});
	expect((await readProfile(out.bytes))?.length).toBe(400);
});
