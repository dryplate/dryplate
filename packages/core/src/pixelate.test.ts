import { beforeAll, expect, test } from "vitest";
import { decode, encode } from "./codec";
import pixelate, { pixelateImage } from "./ops/pixelate";
import { blockSize } from "./pixels";
import { setupNode } from "./test-node";

beforeAll(setupNode);

// Left half black, right half white, 8 x 4.
function halves(): ImageData {
	const img = new ImageData(8, 4);
	for (let p = 0; p < img.data.length; p += 4) {
		const x = (p / 4) % 8;
		img.data.set(x < 4 ? [0, 0, 0, 255] : [255, 255, 255, 255], p);
	}
	return img;
}
const at = (img: ImageData, x: number, y: number) =>
	Array.from(
		img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4),
	);

test("pixelateImage: blocks take their average; clear pixels don't darken", () => {
	const out = pixelateImage(halves(), 8);
	expect(at(out, 0, 0)).toEqual([128, 128, 128, 255]);
	expect(at(out, 7, 3)).toEqual([128, 128, 128, 255]);
	const edge = pixelateImage(halves(), 4);
	expect(at(edge, 3, 0)).toEqual([0, 0, 0, 255]);
	expect(at(edge, 4, 0)).toEqual([255, 255, 255, 255]);
	// Half red, half clear: still pure red, half as opaque.
	const half = new ImageData(2, 1);
	half.data.set([255, 0, 0, 255, 0, 0, 0, 0]);
	expect(at(pixelateImage(half, 2), 1, 0)).toEqual([255, 0, 0, 128]);
});

test("blockSize scales with the shorter side and never drops below 2", () => {
	expect(blockSize(4000, 3000, 20)).toBe(120);
	expect(blockSize(100, 50, 1)).toBe(2);
});

test("pixelate op: only the drawn box changes", async () => {
	// 40 x 20, black up to x 18: the 4 px block at x 16–19 straddles the edge.
	const img = new ImageData(40, 20);
	for (let p = 0; p < img.data.length; p += 4)
		img.data.set((p / 4) % 40 < 18 ? [0, 0, 0, 255] : [255, 255, 255, 255], p);
	const png = await encode(img, "png", 90);
	const out = await decode(
		(await pixelate(png, { size: "100", areas: "0.25,0,0.5,1" })).bytes,
	);
	expect(at(out, 17, 5)).toEqual([128, 128, 128, 255]);
	expect(at(out, 0, 5)).toEqual([0, 0, 0, 255]);
	expect(at(out, 39, 5)).toEqual([255, 255, 255, 255]);
});
