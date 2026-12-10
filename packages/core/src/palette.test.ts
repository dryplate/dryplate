import { expect, test } from "vitest";
import { palette } from "./palette";

// 50% red, 30% blue, 20% green, then a run of transparent pixels.
function bands(): Uint8ClampedArray {
	const out: number[] = [];
	const add = (n: number, rgba: number[]) => {
		for (let i = 0; i < n; i++) out.push(...rgba);
	};
	add(50, [255, 0, 0, 255]);
	add(30, [0, 0, 255, 255]);
	add(20, [0, 160, 0, 255]);
	add(40, [255, 255, 255, 0]);
	return new Uint8ClampedArray(out);
}

test("finds each colour with its share, biggest first, ignoring transparent pixels", () => {
	expect(palette(bands(), 3)).toEqual([
		{ hex: "#ff0000", rgb: [255, 0, 0], share: 0.5 },
		{ hex: "#0000ff", rgb: [0, 0, 255], share: 0.3 },
		{ hex: "#00a000", rgb: [0, 160, 0], share: 0.2 },
	]);
});

test("asking for more colours than the image has returns only the real ones", () => {
	expect(palette(bands(), 12).map((s) => s.hex)).toEqual([
		"#ff0000",
		"#0000ff",
		"#00a000",
	]);
});

test("a fully transparent image has no palette", () => {
	expect(palette(new Uint8ClampedArray(16), 5)).toEqual([]);
});
