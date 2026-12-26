import { decode, encode, keepFormat } from "../codec";
import { type Box, cropImage } from "../pixels";
import { addProfile, profileOf } from "../profile";
import type { Op } from "../types";
import { zipStore } from "../zip";

// Edges at round(i × size / n), so tiles differ by at most 1 px and always add up to the whole image.
export function tileBoxes(
	w: number,
	h: number,
	rows: number,
	cols: number,
): Box[] {
	const at = (i: number, size: number, n: number) => Math.round((i * size) / n);
	const boxes: Box[] = [];
	for (let r = 0; r < rows; r++)
		for (let c = 0; c < cols; c++) {
			const x = at(c, w, cols);
			const y = at(r, h, rows);
			boxes.push({
				x,
				y,
				width: at(c + 1, w, cols) - x,
				height: at(r + 1, h, rows) - y,
			});
		}
	return boxes;
}

const count = (v: string | undefined, dflt: number) => {
	const n = Math.round(Number(v ?? dflt));
	return Number.isFinite(n) ? Math.min(20, Math.max(1, n)) : dflt;
};

// Options: `rows` and `cols` 1–20 (1 × 3). Returns a zip of tiles named row1-col1.jpg …, in reading order.
const split: Op = async (input, opts) => {
	const img = await decode(input);
	const rows = count(opts.rows, 1);
	const cols = count(opts.cols, 3);
	if (cols > img.width || rows > img.height)
		throw new Error(
			`The image is only ${img.width} × ${img.height} px. Use fewer tiles.`,
		);
	const format = keepFormat(input);
	const ext = format === "jpeg" ? "jpg" : format;
	// keepProfile can't see inside the zip, so each tile gets the colour profile here.
	const icc = await profileOf([input]);
	const boxes = tileBoxes(img.width, img.height, rows, cols);
	const tiles = await Promise.all(
		boxes.map(async (b, i) => {
			const bytes = await encode(
				cropImage(img, b),
				format,
				Number(opts.quality ?? 90),
			);
			return {
				name: `row${Math.floor(i / cols) + 1}-col${(i % cols) + 1}.${ext}`,
				bytes: icc ? await addProfile(bytes, icc) : bytes,
			};
		}),
	);
	const first = boxes[0] as Box;
	return {
		bytes: zipStore(tiles),
		type: "application/zip",
		note: `${boxes.length} tiles of about ${first.width} × ${first.height} px.`,
	};
};

export default split;
