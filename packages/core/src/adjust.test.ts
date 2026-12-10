import { beforeAll, expect, test } from "vitest";
import { decode, encode } from "./codec";
import adjust, { adjustImage } from "./ops/adjust";
import { setupNode } from "./test-node";

beforeAll(setupNode);

const NONE = { exposure: 0, brightness: 1, contrast: 1, saturation: 1 };
const one = (rgba: number[]) => {
	const img = new ImageData(1, 1);
	img.data.set(rgba);
	return img;
};
const px = (img: ImageData) => Array.from(img.data.subarray(0, 4));
const run = (rgba: number[], a: Partial<typeof NONE>) =>
	px(adjustImage(one(rgba), { ...NONE, ...a }));

test("adjustImage: each slider matches its CSS filter, alpha kept", () => {
	expect(run([10, 128, 250, 77], {})).toEqual([10, 128, 250, 77]);
	expect(run([100, 50, 200, 255], { brightness: 1.5 })).toEqual([
		150, 75, 255, 255,
	]);
	expect(run([100, 128, 200, 255], { contrast: 0 })).toEqual([
		128, 128, 128, 255,
	]);
	const [r, g, b] = run([200, 100, 50, 255], { saturation: 0 });
	expect(r).toBe(g);
	expect(g).toBe(b);
	// One stop doubles linear light: sRGB 128 (21.6% light) becomes 43.2%, about sRGB 176.
	expect(run([128, 0, 255, 255], { exposure: 1 })).toEqual([176, 0, 255, 255]);
});

test("adjust op: no change returns the original; a change re-encodes", async () => {
	const img = new ImageData(4, 4);
	for (let p = 0; p < img.data.length; p += 4)
		img.data.set([100, 100, 100, 255], p);
	const png = await encode(img, "png", 90);
	const same = await adjust(png, {
		exposure: "0",
		brightness: "100",
		contrast: "100",
		saturation: "100",
	});
	expect(same.bytes).toBe(png);
	const out = await adjust(png, { brightness: "200", exposure: "junk" });
	expect(out.type).toBe("image/png");
	expect(px(await decode(out.bytes))).toEqual([200, 200, 200, 255]);
});
