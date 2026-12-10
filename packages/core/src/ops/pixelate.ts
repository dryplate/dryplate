import { decode, encode, keepFormat, MIME } from "../codec";
import { blockSize, fractionBox, pasteBoxes } from "../pixels";
import { keepProfile } from "../profile";
import type { Op } from "../types";

// Each `block`×`block` square becomes its average colour. Blocks start at the image's top-left, so boxes drawn
// anywhere share one grid. Colour is averaged premultiplied, so clear pixels don't darken a block's edge.
export function pixelateImage(img: ImageData, block: number): ImageData {
	const { width: w, height: h, data: d } = img;
	const n = Math.max(1, Math.round(block));
	const out = new ImageData(w, h);
	const o = out.data;
	for (let by = 0; by < h; by += n)
		for (let bx = 0; bx < w; bx += n) {
			const ey = Math.min(h, by + n);
			const ex = Math.min(w, bx + n);
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let y = by; y < ey; y++)
				for (let x = bx; x < ex; x++) {
					const p = (y * w + x) * 4;
					const al = d[p + 3] as number;
					r += (d[p] as number) * al;
					g += (d[p + 1] as number) * al;
					b += (d[p + 2] as number) * al;
					a += al;
				}
			const count = (ey - by) * (ex - bx);
			const px = a ? [r / a, g / a, b / a, a / count] : [0, 0, 0, 0];
			for (let y = by; y < ey; y++)
				for (let x = bx; x < ex; x++) o.set(px, (y * w + x) * 4);
		}
	return out;
}

// `size` 1–100 sets the block size (see blockSize). `areas` lists "x,y,w,h" fraction boxes joined by ";";
// without it the whole image is pixelated.
const pixelate: Op = async (input, opts) => {
	const format = keepFormat(input);
	const img = await decode(input);
	const size = Number(opts.size ?? 20);
	const block = blockSize(
		img.width,
		img.height,
		Number.isFinite(size) ? size : 20,
	);
	const done = pixelateImage(img, block);
	const boxes = opts.areas
		?.split(";")
		.map((spec) => fractionBox(img.width, img.height, spec));
	return {
		bytes: await encode(
			boxes ? pasteBoxes(img, done, boxes) : done,
			format,
			Number(opts.quality ?? 90),
		),
		type: MIME[format],
	};
};

export default keepProfile(pixelate);
