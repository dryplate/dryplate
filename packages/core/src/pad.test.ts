import { beforeAll, expect, test } from "vitest";
import { decode, encode, sniff } from "./codec";
import pad, { padBox, paste } from "./ops/pad";
import { setupNode } from "./test-node";

beforeAll(setupNode);

// 8 × 4, solid red.
function wide(): ImageData {
	const img = new ImageData(8, 4);
	for (let p = 0; p < img.data.length; p += 4)
		img.data.set([255, 0, 0, 255], p);
	return img;
}
const pixel = (img: ImageData, x: number, y: number) =>
	Array.from(
		img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4),
	);

test("padBox: grows to the ratio, never crops, centres the image", () => {
	expect(padBox(8, 4, 0, "1:1")).toEqual({ x: 0, y: 2, width: 8, height: 8 });
	expect(padBox(4, 8, 0, "1:1")).toEqual({ x: 2, y: 0, width: 8, height: 8 });
	expect(padBox(100, 100, 0, "9:16")).toEqual({
		x: 0,
		y: 39,
		width: 100,
		height: 178,
	});
	expect(padBox(100, 100, 0, "16:9")).toEqual({
		x: 39,
		y: 0,
		width: 178,
		height: 100,
	});
	expect(padBox(8, 4, 2, "none")).toEqual({ x: 2, y: 2, width: 12, height: 8 });
	expect(padBox(8, 4, 2, "1:1")).toEqual({ x: 2, y: 4, width: 12, height: 12 });
});

test("paste: half-clear pixel blends over the background", () => {
	const bg = new ImageData(1, 1);
	bg.data.set([0, 0, 255, 255]);
	const top = new ImageData(1, 1);
	top.data.set([255, 0, 0, 128]);
	const [r, g, b, a] = pixel(paste(bg, top, 0, 0), 0, 0) as number[];
	expect(a).toBe(255);
	expect(Math.abs((r as number) - 128)).toBeLessThanOrEqual(1);
	expect(g).toBe(0);
	expect(Math.abs((b as number) - 127)).toBeLessThanOrEqual(1);
});

test("pad op: square with colour, clear makes JPEG a PNG, blur fills the bars", async () => {
	const png = await encode(wide(), "png");
	const out = await decode((await pad(png, { colour: "#00ff00" })).bytes);
	expect([out.width, out.height]).toEqual([8, 8]);
	expect(pixel(out, 0, 0)).toEqual([0, 255, 0, 255]);
	expect(pixel(out, 4, 4)).toEqual([255, 0, 0, 255]);

	const jpg = await encode(wide(), "jpeg", 95);
	const clear = await pad(jpg, { fill: "clear", ratio: "4:5", padding: "1" });
	expect(sniff(clear.bytes)).toBe("png");
	const c = await decode(clear.bytes);
	expect([c.width, c.height]).toEqual([10, 13]);
	expect(pixel(c, 0, 0)[3]).toBe(0);

	const blur = await decode((await pad(png, { fill: "blur" })).bytes);
	const [r, , , a] = pixel(blur, 0, 0) as number[];
	expect(a).toBe(255);
	expect(r).toBeGreaterThan(200); // the bars are the red image, blurred
});

test("pad op: fill is opaque white by default and for junk; #rgb works", async () => {
	const png = await encode(wide(), "png");
	const corner = async (opts: Record<string, string>) =>
		pixel(await decode((await pad(png, opts)).bytes), 0, 0);
	expect(await corner({})).toEqual([255, 255, 255, 255]);
	expect(await corner({ colour: "nope" })).toEqual([255, 255, 255, 255]);
	expect(await corner({ colour: "#0f0" })).toEqual([0, 255, 0, 255]);
});
