import { beforeAll, expect, test } from "vitest";
import { decode, encode, sniff } from "./codec";
import transparent, { hexRgb, keyOut } from "./ops/transparent";
import { setupNode } from "./test-node";

beforeAll(setupNode);

// 9 x 9 white, a black ring at distance 2 from the centre, white again inside it.
function ring(): ImageData {
	const img = new ImageData(9, 9);
	for (let y = 0; y < 9; y++)
		for (let x = 0; x < 9; x++) {
			const r = Math.max(Math.abs(x - 4), Math.abs(y - 4));
			img.data.set(
				r === 2 ? [0, 0, 0, 255] : [255, 255, 255, 255],
				(y * 9 + x) * 4,
			);
		}
	return img;
}
const alpha = (img: ImageData, x: number, y: number) =>
	img.data[(y * img.width + x) * 4 + 3];

test("keyOut: edges mode clears only the outside background", () => {
	const out = keyOut(ring(), [255, 255, 255], 10, 0, true);
	expect(alpha(out, 0, 0)).toBe(0);
	expect(alpha(out, 2, 4)).toBe(255); // the ring
	expect(alpha(out, 4, 4)).toBe(255); // white inside the ring stays
	const all = keyOut(ring(), [255, 255, 255], 10, 0, false);
	expect(alpha(all, 4, 4)).toBe(0);
});

test("keyOut: soft pixels are partly clear and leave no key colour behind", () => {
	const key: [number, number, number] = [160, 211, 240];
	// Half navy, half the light-blue key, as an antialiased edge would be.
	const mixed = [93, 127, 166];
	const img = new ImageData(1, 1);
	img.data.set([...mixed, 255]);
	const out = keyOut(img, key, 0, 100, false);
	const [r, g, b, a] = Array.from(out.data) as [number, number, number, number];
	expect(a).toBeGreaterThan(0);
	expect(a).toBeLessThan(255);
	// Laid back over the key, it is the original pixel: nothing of the key colour is left in it.
	const over = [r, g, b].map((v, c) =>
		Math.round((v * a + key[c as 0] * (255 - a)) / 255),
	);
	for (const [c, v] of over.entries())
		expect(Math.abs(v - (mixed[c] as number))).toBeLessThanOrEqual(1);
	// And it is darker than the mix, not a pale blue.
	expect(b).toBeLessThan(mixed[2] as number);
});

test("hexRgb", () => {
	expect(hexRgb("#00ff80")).toEqual([0, 255, 128]);
	expect(hexRgb("#0f0")).toEqual([0, 255, 0]);
	expect(hexRgb(undefined)).toEqual([255, 255, 255]);
});

test("transparent op: JPEG becomes PNG with a clear corner; webp on request", async () => {
	const jpg = await encode(ring(), "jpeg", 95);
	const out = await transparent(jpg, {});
	expect(out.type).toBe("image/png");
	const img = await decode(out.bytes);
	expect(alpha(img, 0, 0)).toBe(0);
	expect(alpha(img, 4, 4)).toBe(255);
	const webp = await transparent(jpg, { format: "webp" });
	expect(sniff(webp.bytes)).toBe("webp");
});
