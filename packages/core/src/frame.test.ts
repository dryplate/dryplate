import { beforeAll, expect, test } from "vitest";
import { decode, encode, sniff } from "./codec";
import frame from "./ops/frame";
import { parseHex, roundFrame } from "./pixels";
import { setupNode } from "./test-node";

beforeAll(setupNode);

function solid(w: number, h: number, rgba: number[]): ImageData {
	const img = new ImageData(w, h);
	for (let p = 0; p < img.data.length; p += 4) img.data.set(rgba, p);
	return img;
}
const px = (img: ImageData, x: number, y: number) =>
	Array.from(
		img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4),
	);

test("roundFrame: clear corners, solid middle, soft arc", () => {
	const out = roundFrame(
		solid(100, 100, [200, 0, 0, 255]),
		20,
		0,
		[0, 0, 0, 0],
	);
	expect([out.width, out.height]).toEqual([100, 100]);
	expect(px(out, 0, 0)[3]).toBe(0);
	expect(px(out, 50, 50)).toEqual([200, 0, 0, 255]);
	expect(px(out, 50, 0)).toEqual([200, 0, 0, 255]); // straight edge stays crisp
	// Some pixels on the arc are partly covered.
	const corner: number[] = [];
	for (let y = 0; y < 20; y++)
		for (let x = 0; x < 20; x++) corner.push(px(out, x, y)[3] as number);
	expect(corner.some((a) => a > 0 && a < 255)).toBe(true);
});

test("roundFrame: border grows the image and surrounds it", () => {
	const out = roundFrame(
		solid(40, 20, [0, 0, 255, 255]),
		0,
		5,
		[255, 255, 255, 255],
	);
	expect([out.width, out.height]).toEqual([50, 30]);
	expect(px(out, 0, 0)).toEqual([255, 255, 255, 255]);
	expect(px(out, 4, 15)).toEqual([255, 255, 255, 255]);
	expect(px(out, 5, 15)).toEqual([0, 0, 255, 255]);
	expect(px(out, 25, 15)).toEqual([0, 0, 255, 255]);
});

test("roundFrame: the border stays outside a transparent image", () => {
	const out = roundFrame(solid(10, 10, [0, 0, 0, 0]), 0, 2, [0, 128, 0, 255]);
	expect(px(out, 1, 1)).toEqual([0, 128, 0, 255]);
	expect(px(out, 7, 7)[3]).toBe(0);
});

test("parseHex", () => {
	expect(parseHex("#ffb020")).toEqual([255, 176, 32, 255]);
	expect(parseHex("#0f0")).toEqual([0, 255, 0, 255]);
	expect(parseHex("nope")).toEqual([255, 255, 255, 255]);
});

test("frame op: JPEG with rounded corners becomes PNG with clear corners", async () => {
	const jpg = await encode(solid(80, 60, [10, 120, 200, 255]), "jpeg", 90);
	const out = await frame(jpg, { radius: "20", border: "0" });
	expect(out.type).toBe("image/png");
	expect(out.note).toMatch(/PNG/);
	const img = await decode(out.bytes);
	expect([img.width, img.height]).toEqual([80, 60]);
	expect(px(img, 0, 0)[3]).toBe(0);
});

test("frame op: square border only keeps JPEG", async () => {
	const jpg = await encode(solid(80, 60, [10, 120, 200, 255]), "jpeg", 90);
	const out = await frame(jpg, {
		radius: "0",
		border: "10",
		colour: "#000000",
	});
	expect(sniff(out.bytes)).toBe("jpeg");
	expect(out.note).toBeUndefined();
	const img = await decode(out.bytes);
	expect([img.width, img.height]).toEqual([92, 72]); // 10% of 60 = 6 px each side
});
