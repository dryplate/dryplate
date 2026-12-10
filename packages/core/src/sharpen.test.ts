import { beforeAll, expect, test } from "vitest";
import { decode, encode } from "./codec";
import sharpen, { unsharp } from "./ops/sharpen";
import { blurImage } from "./pixels";
import { setupNode } from "./test-node";

beforeAll(setupNode);

// A soft vertical edge from dark grey to light grey, 20 x 4.
function edge(): ImageData {
	const img = new ImageData(20, 4);
	for (let y = 0; y < 4; y++)
		for (let x = 0; x < 20; x++) {
			const v = x < 9 ? 80 : x > 10 ? 170 : 125;
			img.data.set([v, v, v, 255], (y * 20 + x) * 4);
		}
	return img;
}
const at = (img: ImageData, x: number) => img.data[(1 * 20 + x) * 4] as number;

test("unsharp: steepens an edge, leaves flat areas and alpha alone", () => {
	const img = edge();
	const out = unsharp(edge(), blurImage(img, 1), 1, 0);
	expect(at(out, 2)).toBe(80); // flat, far from the edge
	expect(at(out, 8)).toBeLessThan(80); // dark side gets darker
	expect(at(out, 11)).toBeGreaterThan(170); // light side gets lighter
	expect(out.data[3]).toBe(255);
});

test("unsharp: threshold skips small differences", () => {
	const img = edge();
	const out = unsharp(edge(), blurImage(img, 1), 1, 200);
	expect(Array.from(out.data)).toEqual(Array.from(img.data));
});

test("sharpen op: PNG stays PNG, same size, edge steeper", async () => {
	const png = await encode(edge(), "png", 90);
	const out = await sharpen(png, { amount: "150", radius: "2" });
	expect(out.type).toBe("image/png");
	const img = await decode(out.bytes);
	expect([img.width, img.height]).toEqual([20, 4]);
	expect(at(img, 8)).toBeLessThan(80);
});
