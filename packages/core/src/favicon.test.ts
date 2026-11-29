import { beforeAll, expect, test } from "vitest";
import { decode, encode, sniff } from "./codec";
import { encodeIco } from "./ico";
import favicon, { ICO_SIZES, PNG_SIZES, TAGS } from "./ops/favicon";
import { padSquare } from "./pixels";
import { fixture, setupNode } from "./test-node";
import { zipStore } from "./zip";

beforeAll(setupNode);

// Reads a store-only zip through its central directory, the way unzip tools do.
function unzip(b: Uint8Array): Record<string, Uint8Array<ArrayBuffer>> {
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const end = b.length - 22;
	expect(v.getUint32(end, true)).toBe(0x06054b50);
	const count = v.getUint16(end + 10, true);
	let at = v.getUint32(end + 16, true);
	const out: Record<string, Uint8Array<ArrayBuffer>> = {};
	for (let n = 0; n < count; n++) {
		expect(v.getUint32(at, true)).toBe(0x02014b50);
		expect(v.getUint16(at + 10, true)).toBe(0); // stored
		const size = v.getUint32(at + 20, true);
		const nameLen = v.getUint16(at + 28, true);
		const local = v.getUint32(at + 42, true);
		const name = new TextDecoder().decode(
			b.subarray(at + 46, at + 46 + nameLen),
		);
		const data = local + 30 + v.getUint16(local + 26, true);
		out[name] = b.slice(data, data + size);
		at += 46 + nameLen;
	}
	return out;
}

function icoSizes(b: Uint8Array): { size: number; png: Uint8Array }[] {
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
	expect([v.getUint16(0, true), v.getUint16(2, true)]).toEqual([0, 1]);
	return Array.from({ length: v.getUint16(4, true) }, (_, n) => {
		const e = 6 + 16 * n;
		const off = v.getUint32(e + 12, true);
		return {
			size: b[e] || 256,
			png: b.subarray(off, off + v.getUint32(e + 8, true)),
		};
	});
}

test("zipStore: known CRC and names survive a round trip", () => {
	const z = zipStore([
		{ name: "a.txt", bytes: new TextEncoder().encode("hello") },
	]);
	// CRC-32 of "hello".
	expect(new DataView(z.buffer).getUint32(14, true)).toBe(0x3610a686);
	expect(new TextDecoder().decode(unzip(z)["a.txt"])).toBe("hello");
});

test("encodeIco: 256 is written as 0, and other sizes are refused", () => {
	const png = new Uint8Array([1, 2, 3]);
	const ico = encodeIco([{ size: 256, png }]);
	expect(ico[6]).toBe(0);
	expect(icoSizes(ico)[0]?.png).toEqual(png);
	expect(() => encodeIco([{ size: 300, png }])).toThrow("1–256");
});

test("padSquare: centres a wide image on a clear square", () => {
	const img = new ImageData(4, 2);
	img.data.fill(255);
	const sq = padSquare(img, [0, 0, 0, 0]);
	expect([sq.width, sq.height]).toEqual([4, 4]);
	expect(sq.data[3]).toBe(0); // top row is padding
	expect(sq.data[4 * 4 + 3]).toBe(255); // second row is the image
});

test("favicon: JPEG photo gives the full set at the right sizes", async () => {
	const out = await favicon(await fixture("photo.jpg"), { name: "My site" });
	expect(out.type).toBe("application/zip");
	const files = unzip(out.bytes);
	expect(Object.keys(files)).toEqual([
		"favicon.ico",
		...Object.keys(PNG_SIZES),
		"site.webmanifest",
		"favicon-tags.html",
	]);

	const ico = icoSizes(files["favicon.ico"] as Uint8Array);
	expect(ico.map((i) => i.size)).toEqual(ICO_SIZES);
	for (const { size, png } of ico) {
		expect(sniff(png)).toBe("png");
		const img = await decode(png.slice());
		expect([img.width, img.height]).toEqual([size, size]);
	}
	for (const [name, size] of Object.entries(PNG_SIZES)) {
		const img = await decode(files[name] as Uint8Array<ArrayBuffer>);
		expect([img.width, img.height], name).toEqual([size, size]);
	}

	const manifest = JSON.parse(
		new TextDecoder().decode(files["site.webmanifest"]),
	);
	expect(manifest.name).toBe("My site");
	expect(manifest.icons.map((i: { src: string }) => i.src)).toEqual([
		"/icon-192.png",
		"/icon-512.png",
	]);
	expect(new TextDecoder().decode(files["favicon-tags.html"])).toBe(TAGS);
	// The fixture is 200 px square.
	expect(out.note).toBe(
		"Your image is 200 px, so the 512 px icon is enlarged and may look soft.",
	);
});

test("favicon: transparency kept, except on Apple's icon", async () => {
	const logo = new ImageData(600, 300);
	for (let i = 0; i < logo.data.length; i += 4)
		logo.data.set([200, 30, 30, 255], i);
	const out = await favicon(await encode(logo, "png"), {});
	expect(out.note).toBe("Padded to a square from 600 × 300.");
	const files = unzip(out.bytes);
	const corner = async (name: string) =>
		(await decode(files[name] as Uint8Array<ArrayBuffer>)).data.slice(0, 4);
	expect([...(await corner("icon-512.png"))][3]).toBe(0);
	expect([...(await corner("apple-touch-icon.png"))]).toEqual([
		255, 255, 255, 255,
	]);
	const manifest = JSON.parse(
		new TextDecoder().decode(files["site.webmanifest"]),
	);
	expect(manifest.name).toBeUndefined();
});

test("favicon: a big square image needs no note", async () => {
	const out = await favicon(await encode(new ImageData(1500, 1500), "png"), {});
	expect(out.note).toBeUndefined();
});
