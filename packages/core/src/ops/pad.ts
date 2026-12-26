import { decode, encode, engine, keepFormat, MIME, scale } from "../codec";
import {
	type Box,
	blurImage,
	centerBox,
	cropImage,
	MAX_PIXELS,
	parseHex,
} from "../pixels";
import { keepProfile } from "../profile";
import type { Op } from "../types";

// Canvas for a w × h image with `pad` px on every side, then grown (never cropped) to `ratio` ("4:5"; junk keeps
// the shape). Returns where the image sits, centred.
export function padBox(
	w: number,
	h: number,
	pad: number,
	ratio: string | undefined,
): Box {
	const iw = w + 2 * pad;
	const ih = h + 2 * pad;
	const [a, b] = (ratio ?? "").split(":").map(Number);
	let W = iw;
	let H = ih;
	if (a && b && a > 0 && b > 0) {
		if (iw / ih > a / b) H = Math.max(ih, Math.round((iw * b) / a));
		else W = Math.max(iw, Math.round((ih * a) / b));
	}
	return {
		x: Math.floor((W - w) / 2),
		y: Math.floor((H - h) / 2),
		width: W,
		height: H,
	};
}

// Lays `img` over `bg` at x, y (source-over, straight alpha).
export function paste(bg: ImageData, img: ImageData, x: number, y: number) {
	const s = img.data;
	const d = bg.data;
	for (let row = 0; row < img.height; row++) {
		const from = row * img.width * 4;
		const to = ((y + row) * bg.width + x) * 4;
		for (let i = 0; i < img.width * 4; i += 4) {
			const a = (s[from + i + 3] as number) / 255;
			const p = to + i;
			if (a === 1) d.set(s.subarray(from + i, from + i + 4), p);
			if (a === 1 || a === 0) continue;
			const da = ((d[p + 3] as number) / 255) * (1 - a);
			const out = a + da;
			for (let c = 0; c < 3; c++)
				d[p + c] =
					((s[from + i + c] as number) * a + (d[p + c] as number) * da) / out;
			d[p + 3] = out * 255;
		}
	}
	return bg;
}

// The image itself, scaled to cover the canvas and heavily blurred. Blurred small, then scaled up: same look,
// a fraction of the work on a 30 MP canvas.
async function blurredCover(
	img: ImageData,
	W: number,
	H: number,
): Promise<ImageData> {
	const cover = cropImage(img, centerBox(img.width, img.height, `${W}:${H}`));
	const s = Math.min(1, 200 / Math.max(cover.width, cover.height));
	const small = await scale(cover, {
		width: Math.max(1, Math.round(cover.width * s)),
		height: Math.max(1, Math.round(cover.height * s)),
	});
	const r = Math.max(1, Math.round(Math.max(small.width, small.height) / 25));
	const soft = await (engine()?.blur(small, r) ?? blurImage(small, r));
	return scale(soft, { width: W, height: H });
}

// Options: `ratio` "1:1" (default), "4:5", "9:16", "16:9" or "none"; `padding` px on every side (0);
// `fill` colour (default), clear or blur; `colour` "#rgb" or "#rrggbb" (white). Clear makes a JPEG a PNG.
const pad: Op = async (input, opts) => {
	const img = await decode(input);
	const px = Math.round(Number(opts.padding ?? 0));
	const padding = Number.isFinite(px) ? Math.min(10_000, Math.max(0, px)) : 0;
	const at = padBox(img.width, img.height, padding, opts.ratio ?? "1:1");
	if (at.width * at.height > MAX_PIXELS)
		throw new Error(
			"The padded image would be over 100 megapixels. Use less padding.",
		);
	let bg: ImageData;
	if (opts.fill === "blur") bg = await blurredCover(img, at.width, at.height);
	else {
		bg = new ImageData(at.width, at.height);
		if (opts.fill !== "clear") {
			const fill = parseHex(opts.colour);
			for (let p = 0; p < bg.data.length; p += 4) bg.data.set(fill, p);
		}
	}
	const kept = keepFormat(input);
	const format = opts.fill === "clear" && kept === "jpeg" ? "png" : kept;
	return {
		bytes: await encode(
			paste(bg, img, at.x, at.y),
			format,
			Number(opts.quality ?? 90),
		),
		type: MIME[format],
	};
};

export default keepProfile(pad);
