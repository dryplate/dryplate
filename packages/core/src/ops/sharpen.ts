import { decode, encode, engine, keepFormat, MIME } from "../codec";
import { blurImage } from "../pixels";
import { keepProfile } from "../profile";
import type { Op } from "../types";

// Unsharp mask: push each channel away from its blurred self. `amount` is a multiplier (1 = 100%), `threshold` the
// smallest difference (0 to 255) that gets sharpened, so smooth skin and sky keep their grain down. Alpha is untouched.
export function unsharp(
	img: ImageData,
	blurred: ImageData,
	amount: number,
	threshold: number,
): ImageData {
	const d = img.data;
	const b = blurred.data;
	for (let p = 0; p < d.length; p += 4)
		for (let c = p; c < p + 3; c++) {
			const diff = (d[c] as number) - (b[c] as number);
			// Uint8ClampedArray rounds and clamps.
			if (Math.abs(diff) >= threshold) d[c] = (d[c] as number) + amount * diff;
		}
	return img;
}

// Options: `amount` percent (0 to 500, default 100), `radius` pixels (1 to 5, default 1), `threshold` (0 to 50).
const sharpen: Op = async (input, opts) => {
	const num = (v: string | undefined, dflt: number, lo: number, hi: number) => {
		const n = Number(v ?? dflt);
		return Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : dflt));
	};
	const amount = num(opts.amount, 100, 0, 500) / 100;
	// Whole pixels: the blur is three box passes, which take an integer radius.
	const radius = Math.round(num(opts.radius, 1, 1, 5));
	const threshold = num(opts.threshold, 0, 0, 50);
	const format = keepFormat(input);
	const img = await decode(input);
	const blurred = await (engine()?.blur(img, radius) ?? blurImage(img, radius));
	return {
		bytes: await encode(
			unsharp(img, blurred, amount, threshold),
			format,
			Number(opts.quality ?? 92),
		),
		type: MIME[format],
	};
};

export default keepProfile(sharpen);
