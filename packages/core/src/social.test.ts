import { beforeAll, expect, test } from "vitest";
import { decode, encode, sniff } from "./codec";
import social from "./ops/social";
import { fixture, setupNode } from "./test-node";

beforeAll(setupNode);

// Left half red, right half blue, so a test can tell which part the crop kept.
function halves(w: number, h: number): ImageData {
	const img = new ImageData(w, h);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++)
			img.data.set(
				x < w / 2 ? [255, 0, 0, 255] : [0, 0, 255, 255],
				(y * w + x) * 4,
			);
	return img;
}

// Resampling can nudge a channel by one, so compare the dominant colour.
const hue = (img: ImageData, at: number) => {
	const [r, , b] = img.data.subarray(at * 4, at * 4 + 4);
	return (r as number) > 200 && (b as number) < 50
		? "red"
		: (b as number) > 200 && (r as number) < 50
			? "blue"
			: "mixed";
};

test("social: photo comes out at the exact preset size as JPEG", async () => {
	const out = await social(await fixture("photo.jpg"), {
		width: "1080",
		height: "1350",
	});
	expect(out.type).toBe("image/jpeg");
	const img = await decode(out.bytes);
	expect([img.width, img.height]).toEqual([1080, 1350]);
});

test("social: HEIC becomes JPEG at the exact size", async () => {
	const out = await social(await fixture("photo.heic"), {
		width: "400",
		height: "400",
	});
	expect(sniff(out.bytes)).toBe("jpeg");
	const img = await decode(out.bytes);
	expect([img.width, img.height]).toEqual([400, 400]);
});

test("social: PNG stays PNG, WebP becomes JPEG", async () => {
	const png = await encode(halves(40, 20), "png");
	expect(sniff((await social(png, { width: "10", height: "10" })).bytes)).toBe(
		"png",
	);
	const webp = await encode(halves(40, 20), "webp", 90);
	expect(sniff((await social(webp, { width: "10", height: "10" })).bytes)).toBe(
		"jpeg",
	);
});

test("social: crops to the shape instead of stretching", async () => {
	// A centred square of a 2:1 image is the middle half: red on the left, blue on the right.
	const png = await encode(halves(40, 20), "png");
	const img = await decode(
		(await social(png, { width: "10", height: "10" })).bytes,
	);
	expect(hue(img, 0)).toBe("red");
	expect(hue(img, 9)).toBe("blue");
});

test("social: a hand-picked box decides what stays", async () => {
	const png = await encode(halves(40, 20), "png");
	const out = await social(png, {
		width: "10",
		height: "10",
		box: "0.5,0,0.5,1",
	});
	const img = await decode(out.bytes);
	expect(hue(img, 0)).toBe("blue");
	expect(hue(img, 99)).toBe("blue");
});

test("social: warns when enlarging, refuses no size or a giant one", async () => {
	const png = await encode(halves(40, 20), "png");
	expect((await social(png, { width: "40", height: "40" })).note).toContain(
		"20 × 20",
	);
	expect(
		(await social(png, { width: "10", height: "10" })).note,
	).toBeUndefined();
	await expect(social(png, {})).rejects.toThrow("Choose a size");
	await expect(
		social(png, { width: "20000", height: "20000" }),
	).rejects.toThrow("100 megapixels");
});
