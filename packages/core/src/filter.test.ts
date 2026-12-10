import { beforeAll, expect, test } from "vitest";
import { decode, encode, sniff } from "./codec";
import filter, { filterImage } from "./ops/filter";
import { setupNode } from "./test-node";

beforeAll(setupNode);

const one = (rgba: number[]) => {
	const img = new ImageData(1, 1);
	img.data.set(rgba);
	return img;
};
const px = (img: ImageData) => Array.from(img.data.subarray(0, 4));

test("filterImage: grayscale, sepia and invert keep alpha", () => {
	expect(px(filterImage(one([255, 0, 0, 128]), "grayscale"))).toEqual([
		54, 54, 54, 128,
	]);
	expect(px(filterImage(one([255, 255, 255, 255]), "grayscale"))).toEqual([
		255, 255, 255, 255,
	]);
	// White goes past 255 in the sepia matrix and is clamped; mid grey turns warm.
	expect(px(filterImage(one([255, 255, 255, 255]), "sepia"))).toEqual([
		255, 255, 239, 255,
	]);
	const [r, g, b] = px(filterImage(one([128, 128, 128, 255]), "sepia"));
	expect(r).toBeGreaterThan(g as number);
	expect(g).toBeGreaterThan(b as number);
	expect(px(filterImage(one([10, 200, 255, 7]), "invert"))).toEqual([
		245, 55, 0, 7,
	]);
});

test("filter op: PNG stays PNG and turns grey", async () => {
	const img = new ImageData(4, 4);
	for (let p = 0; p < img.data.length; p += 4)
		img.data.set([0, 120, 255, 255], p);
	const out = await filter(await encode(img, "png", 90), {});
	expect(sniff(out.bytes)).toBe("png");
	const [r, g, b] = px(await decode(out.bytes));
	expect(r).toBe(g);
	expect(g).toBe(b);
	await expect(filter(out.bytes, { filter: "nope" })).rejects.toThrow(
		"Unknown filter",
	);
});
