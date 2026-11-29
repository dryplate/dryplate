import { beforeAll, expect, test } from "vitest";
import { decode, encode, ORIENT } from "./codec";
import { readExif } from "./exif";
import { orientationApp1, stripJpeg } from "./metadata";
import pdf from "./ops/pdf";
import { layout, ORIENT_MATRIX, PAPER } from "./pdf";
import { rotateImage } from "./pixels";
import { fixture, setupNode } from "./test-node";

beforeAll(setupNode);

const latin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

function indexOf(hay: Uint8Array, needle: Uint8Array): number {
	outer: for (let i = 0; i + needle.length <= hay.length; i++) {
		for (let j = 0; j < needle.length; j++)
			if (hay[i + j] !== needle[j]) continue outer;
		return i;
	}
	return -1;
}

// What a reader checks first: header, trailer, and every xref offset landing on its object.
function parse(b: Uint8Array) {
	const text = latin1(b);
	expect(text.startsWith("%PDF-1.4\n")).toBe(true);
	expect(text.endsWith("%%EOF\n")).toBe(true);
	const xref = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)?.[1]);
	expect(text.slice(xref, xref + 5)).toBe("xref\n");
	const count = Number(text.slice(xref).match(/^xref\n0 (\d+)\n/)?.[1]);
	const rows = text
		.slice(xref)
		.split("\n")
		.slice(3, 2 + count);
	rows.forEach((row, n) => {
		const at = Number(row.slice(0, 10));
		expect(text.slice(at, at + `${n + 1} 0 obj`.length)).toBe(`${n + 1} 0 obj`);
	});
	const boxes = [...text.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(
		(m) => [Number(m[1]), Number(m[2])],
	);
	return { text, count: Number(text.match(/\/Count (\d+)/)?.[1]), boxes };
}

// The stream that follows the first dictionary matching `pattern`.
function stream(b: Uint8Array, pattern: RegExp): Uint8Array {
	const text = latin1(b);
	const m = pattern.exec(text);
	if (!m) throw new Error(`no ${pattern}`);
	const dict = text.slice(m.index, text.indexOf(">>\nstream\n", m.index));
	const length = Number(dict.match(/\/Length (\d+)/)?.[1]);
	const start = text.indexOf(">>\nstream\n", m.index) + ">>\nstream\n".length;
	return b.subarray(start, start + length);
}

async function inflate(b: Uint8Array): Promise<Uint8Array> {
	const piped = new Blob([b.slice()])
		.stream()
		.pipeThrough(new DecompressionStream("deflate"));
	return new Uint8Array(await new Response(piped).arrayBuffer());
}

test("pdf: a JPG goes in byte for byte, without its EXIF", async () => {
	const jpg = await fixture("photo.jpg");
	const out = await pdf(jpg, {});
	expect(out.type).toBe("application/pdf");
	expect(out.note).toBeUndefined();
	const { text, count, boxes } = parse(out.bytes);
	expect(count).toBe(1);
	expect(text).toContain("/Filter /DCTDecode");
	const embedded = stream(out.bytes, /\/Subtype \/Image/);
	expect(embedded).toEqual(stripJpeg(jpg));
	expect(indexOf(out.bytes, stripJpeg(jpg))).toBeGreaterThan(0);
	expect(readExif(embedded).map(([k]) => k)).not.toContain("Location");
	// A4, turned to suit the photo.
	const img = await decode(jpg);
	const [a, b] = PAPER.a4 as [number, number];
	expect(boxes[0]).toEqual(img.width > img.height ? [b, a] : [a, b]);
	expect(text).not.toContain("/Info");
});

test("pdf: pages follow the drop order; PNG stays lossless, HEIC becomes JPEG", async () => {
	const px = new ImageData(3, 2);
	for (let i = 0; i < 6; i++)
		px.data.set([i * 40, 255 - i * 40, 7, 255], i * 4);
	// A clear pixel lands on the white page as it would on screen.
	px.data[23] = 0;
	const png = await encode(px, "png");
	const out = await pdf(png, { size: "letter" }, [
		png,
		await fixture("photo.heic"),
		await fixture("photo.jpg"),
	]);
	const { count, boxes, text } = parse(out.bytes);
	expect(count).toBe(3);
	expect(boxes).toHaveLength(3);
	expect(boxes[0]).toEqual([792, 612]);
	expect(out.note).toMatch(/^1 image was stored as JPEG/);
	const raw = await inflate(stream(out.bytes, /\/Width 3 \/Height 2/));
	expect([...raw.subarray(0, 6)]).toEqual([0, 255, 7, 40, 215, 7]);
	expect([...raw.subarray(15, 18)]).toEqual([255, 255, 255]);
	expect(text.match(/\/FlateDecode/g)).toHaveLength(1);
	expect(text.match(/\/DCTDecode/g)).toHaveLength(2);
});

test("pdf: fit pages are the image at 96 px per inch plus the margin", async () => {
	const png = await encode(new ImageData(400, 200), "png");
	const fit = parse((await pdf(png, { size: "fit", margin: "none" })).bytes);
	expect(fit.boxes[0]).toEqual([300, 150]);
	const padded = parse((await pdf(png, { size: "fit" })).bytes);
	expect(padded.boxes[0]).toEqual([372, 222]);
});

test("pdf: layout centres the image inside the margin and never past it", () => {
	const page = layout({ width: 1000, height: 1000 }, 1, { size: "a4" });
	expect(page.box.width).toBeCloseTo(595.28 - 72);
	expect(page.box.x).toBeCloseTo(36);
	expect(page.box.y).toBeCloseTo((841.89 - page.box.height) / 2);
	// A sideways phone photo (stored 4:3 wide, EXIF 6) is a portrait page.
	const turned = layout({ width: 4000, height: 3000 }, 6, {});
	expect(turned.width).toBeLessThan(turned.height);
	expect(turned.box.height / turned.box.width).toBeCloseTo(4 / 3);
	// Huge images still fit a page readers accept.
	const big = layout({ width: 30000, height: 100 }, 1, { size: "fit" });
	expect(big.width).toBeLessThanOrEqual(14400);
});

test("pdf: EXIF matrices draw the stored pixels where the upright image has them", () => {
	const [w, h] = [3, 2];
	const stored = new ImageData(w, h);
	for (let i = 0; i < w * h; i++) stored.data.set([i, 0, 0, 255], i * 4);
	for (const o of [1, 2, 3, 4, 5, 6, 7, 8]) {
		const [deg, flipH, flipV] = ORIENT[o] ?? [0, false, false];
		const upright = rotateImage(stored, deg, flipH, flipV);
		const [a, b, c, d, e, f] = ORIENT_MATRIX[o] as number[];
		for (let row = 0; row < h; row++)
			for (let col = 0; col < w; col++) {
				// Pixel centre in the image's unit square, top row at v = 1.
				const [u, v] = [(col + 0.5) / w, 1 - (row + 0.5) / h];
				const X = (a as number) * u + (c as number) * v + (e as number);
				const Y = (b as number) * u + (d as number) * v + (f as number);
				const ux = Math.floor(X * upright.width);
				const uy = Math.floor((1 - Y) * upright.height);
				expect(
					upright.data[(uy * upright.width + ux) * 4],
					`orientation ${o}`,
				).toBe(row * w + col);
			}
	}
});

test("pdf: a turned JPG keeps its pixels and gets the turn in the page", async () => {
	const jpg = await encode(new ImageData(40, 20), "jpeg", 90);
	// Stored 40 × 20 and tagged as needing a quarter turn.
	const tagged = new Uint8Array([
		...jpg.subarray(0, 2),
		...orientationApp1(6),
		...jpg.subarray(2),
	]);
	const out = await pdf(tagged, { size: "fit", margin: "none" });
	const { text, boxes } = parse(out.bytes);
	expect(text).toContain("0 -1 1 0 0 1 cm");
	expect(text).toContain("/Width 40 /Height 20");
	expect(boxes[0]).toEqual([15, 30]);
});

test("pdf: a file that isn't an image fails with a plain message", async () => {
	await expect(
		pdf(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), {}),
	).rejects.toThrow(/supported image/);
});
