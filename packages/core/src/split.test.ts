import { beforeAll, expect, test } from "vitest";
import { decode, encode } from "./codec";
import split, { tileBoxes } from "./ops/split";
import { addProfile, readProfile } from "./profile";
import { setupNode } from "./test-node";

beforeAll(setupNode);

test("tileBoxes: tiles cover the image exactly, in reading order", () => {
	const boxes = tileBoxes(10, 7, 2, 3);
	expect(boxes).toHaveLength(6);
	expect(boxes[0]).toEqual({ x: 0, y: 0, width: 3, height: 4 });
	expect(boxes[5]).toEqual({ x: 7, y: 4, width: 3, height: 3 });
	expect(boxes.reduce((n, b) => n + b.width * b.height, 0)).toBe(70);
});

// Stored zip: local header is 30 bytes + name, then the data. Enough to pull the entries back out.
function unzip(z: Uint8Array): { name: string; bytes: Uint8Array }[] {
	const v = new DataView(z.buffer, z.byteOffset);
	const out = [];
	for (let p = 0; v.getUint32(p, true) === 0x04034b50; ) {
		const size = v.getUint32(p + 18, true);
		const nameLen = v.getUint16(p + 26, true);
		const extra = v.getUint16(p + 28, true);
		const name = new TextDecoder().decode(z.subarray(p + 30, p + 30 + nameLen));
		const start = p + 30 + nameLen + extra;
		out.push({ name, bytes: z.subarray(start, start + size) });
		p = start + size;
	}
	return out;
}

test("split op: 1 × 3 gives three PNG tiles with the right pixels", async () => {
	const img = new ImageData(6, 2);
	for (let x = 0; x < 6; x++)
		for (let y = 0; y < 2; y++)
			img.data.set([x * 40, 0, 0, 255], (y * 6 + x) * 4);
	const out = await split(await encode(img, "png"), { rows: "1", cols: "3" });
	expect(out.type).toBe("application/zip");
	const tiles = unzip(out.bytes);
	expect(tiles.map((t) => t.name)).toEqual([
		"row1-col1.png",
		"row1-col2.png",
		"row1-col3.png",
	]);
	const last = await decode(new Uint8Array(tiles[2]?.bytes as Uint8Array));
	expect([last.width, last.height]).toEqual([2, 2]);
	expect(last.data[0]).toBe(160);
	await expect(
		split(await encode(img, "png"), { rows: "3", cols: "1" }),
	).rejects.toThrow();
});

test.each(["jpeg", "png", "webp", "avif"] as const)(
	"every %s tile keeps the colour profile",
	async (format) => {
		const img = new ImageData(32, 16);
		img.data.fill(200);
		// A fake RGB profile: only the colour-space field at offset 16 matters.
		const icc = new Uint8Array(300).fill(7);
		icc.set(new TextEncoder().encode("RGB "), 16);
		const input = await addProfile(await encode(img, format), icc);
		const tiles = unzip((await split(input, { cols: "2" })).bytes);
		expect(tiles).toHaveLength(2);
		for (const t of tiles) {
			const bytes = new Uint8Array(t.bytes);
			expect(await readProfile(bytes)).toEqual(icc);
			expect((await decode(bytes)).width).toBe(16);
		}
	},
);
