import { decode, encode, keepFormat, MIME } from "../codec";
import { MAX_PIXELS, parseHex, roundFrame } from "../pixels";
import { keepProfile } from "../profile";
import type { Op } from "../types";

// `radius` is a percent of the shorter side (50 makes a circle or pill), `border` a percent of it too, so a batch of
// different sizes looks the same. `colour` is the border's "#rrggbb".
const frame: Op = async (input, opts) => {
	const img = await decode(input);
	const short = Math.min(img.width, img.height);
	const pct = (v: string | undefined, max: number) =>
		Math.min(max, Math.max(0, Number(v ?? 0) || 0)) / 100;
	const border = Math.round(short * pct(opts.border, 20));
	if ((img.width + 2 * border) * (img.height + 2 * border) > MAX_PIXELS)
		throw new Error("That border makes the image over 100 megapixels");
	// Radius is measured on the bordered image, so the curve looks the same with or without a border.
	const radius = (short + 2 * border) * pct(opts.radius, 50);
	const out = roundFrame(img, radius, border, parseHex(opts.colour));
	// Clear corners need alpha; JPEG has none, so it becomes PNG.
	const kept = keepFormat(input);
	const format = radius > 0 && kept === "jpeg" ? "png" : kept;
	return {
		bytes: await encode(out, format, Number(opts.quality ?? 90)),
		type: MIME[format],
		note:
			format !== kept ? "Saved as PNG so the corners stay clear." : undefined,
	};
};

export default keepProfile(frame);
