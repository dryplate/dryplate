import { decode, encode, keepFormat, MIME, sniff } from "../codec";
import { keepProfile } from "../profile";
import type { Op } from "../types";

export type Adjust = {
	// Stops of light, -3 to 3: doubles or halves the light per stop, worked in linear light like a camera.
	exposure: number;
	// Multipliers, 0 to 2, matching CSS `brightness()`, `contrast()` and `saturate()` in sRGB.
	brightness: number;
	contrast: number;
	saturation: number;
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const toLinear = (c: number) =>
	c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const toSrgb = (l: number) =>
	l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;

// Same order and per-step clamping as the page's CSS preview: exposure, brightness, contrast, then saturation.
export function adjustImage(img: ImageData, a: Adjust): ImageData {
	const gain = 2 ** a.exposure;
	// Exposure, brightness and contrast act on each channel alone, so one 256-entry table covers them.
	const lut = new Float32Array(256);
	for (let i = 0; i < 256; i++) {
		const e = toSrgb(clamp01(toLinear(i / 255) * gain));
		const b = clamp01(e * a.brightness);
		lut[i] = clamp01((b - 0.5) * a.contrast + 0.5) * 255;
	}
	const s = a.saturation;
	// The CSS saturate() matrix (Rec. 709 weights).
	const m = [
		0.213 + 0.787 * s,
		0.715 - 0.715 * s,
		0.072 - 0.072 * s,
		0.213 - 0.213 * s,
		0.715 + 0.285 * s,
		0.072 - 0.072 * s,
		0.213 - 0.213 * s,
		0.715 - 0.715 * s,
		0.072 + 0.928 * s,
	];
	const d = img.data;
	for (let p = 0; p < d.length; p += 4) {
		const r = lut[d[p] as number] as number;
		const g = lut[d[p + 1] as number] as number;
		const b = lut[d[p + 2] as number] as number;
		// Uint8ClampedArray rounds and clamps.
		d[p] = (m[0] as number) * r + (m[1] as number) * g + (m[2] as number) * b;
		d[p + 1] =
			(m[3] as number) * r + (m[4] as number) * g + (m[5] as number) * b;
		d[p + 2] =
			(m[6] as number) * r + (m[7] as number) * g + (m[8] as number) * b;
	}
	return img;
}

// Options: `exposure` in stops (-3 to 3), `brightness`, `contrast`, `saturation` in percent (0 to 200, 100 = unchanged).
const adjust: Op = async (input, opts) => {
	const num = (v: string | undefined, dflt: number, lo: number, hi: number) => {
		const n = Number(v ?? dflt);
		return Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : dflt));
	};
	const a: Adjust = {
		exposure: num(opts.exposure, 0, -3, 3),
		brightness: num(opts.brightness, 100, 0, 200) / 100,
		contrast: num(opts.contrast, 100, 0, 200) / 100,
		saturation: num(opts.saturation, 100, 0, 200) / 100,
	};
	const format = keepFormat(input);
	// Re-saving without a change would only lose quality; HEIC still has to become a JPEG.
	const unchanged =
		sniff(input) === format &&
		!a.exposure &&
		a.brightness === 1 &&
		a.contrast === 1 &&
		a.saturation === 1;
	if (unchanged)
		return {
			bytes: input,
			type: MIME[format],
			note: "Nothing to change, so this is your original file.",
		};
	return {
		bytes: await encode(
			adjustImage(await decode(input), a),
			format,
			Number(opts.quality ?? 90),
		),
		type: MIME[format],
	};
};

export default keepProfile(adjust);
