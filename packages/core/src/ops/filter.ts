import { decode, encode, keepFormat, MIME } from "../codec";
import { keepProfile } from "../profile";
import type { Op } from "../types";

export type Filter = "grayscale" | "sepia" | "invert";

// The same matrices as CSS `grayscale(1)` and `sepia(1)`, so the page's CSS preview matches the file. Alpha is untouched.
const MATRIX: Record<Exclude<Filter, "invert">, number[]> = {
	grayscale: [
		0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722,
	],
	sepia: [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131],
};

export function filterImage(img: ImageData, filter: Filter): ImageData {
	const d = img.data;
	const m = filter === "invert" ? undefined : MATRIX[filter];
	for (let p = 0; p < d.length; p += 4) {
		const r = d[p] as number;
		const g = d[p + 1] as number;
		const b = d[p + 2] as number;
		if (!m) {
			d[p] = 255 - r;
			d[p + 1] = 255 - g;
			d[p + 2] = 255 - b;
			continue;
		}
		// Uint8ClampedArray rounds and clamps sepia's >255 values for us.
		for (let c = 0; c < 3; c++)
			d[p + c] =
				(m[c * 3] as number) * r +
				(m[c * 3 + 1] as number) * g +
				(m[c * 3 + 2] as number) * b;
	}
	return img;
}

// `filter` is grayscale (default), sepia or invert.
const filter: Op = async (input, opts) => {
	const name = (opts.filter ?? "grayscale") as Filter;
	if (name !== "grayscale" && name !== "sepia" && name !== "invert")
		throw new Error(`Unknown filter: ${name}`);
	const format = keepFormat(input);
	const img = filterImage(await decode(input), name);
	return {
		bytes: await encode(img, format, Number(opts.quality ?? 90)),
		type: MIME[format],
	};
};

export default keepProfile(filter);
