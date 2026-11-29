import { decode, encode, MIME, scale, sniff } from "../codec";
import { centerBox, cropImage, fractionBox, MAX_PIXELS } from "../pixels";
import { keepProfile } from "../profile";
import type { Op } from "../types";

// A platform asks for an exact size, so this crops to its shape first (never stretches), then scales to the pixel.
// PNG stays PNG for graphics with transparency; everything else becomes JPEG, the one format every platform accepts.
const social: Op = async (input, opts) => {
	const width = Math.round(Number(opts.width));
	const height = Math.round(Number(opts.height));
	if (!(width > 0 && height > 0)) throw new Error("Choose a size first");
	if (width * height > MAX_PIXELS)
		throw new Error("That size is over 100 megapixels. Choose a smaller one.");
	const format = sniff(input) === "png" ? "png" : "jpeg";
	const img = await decode(input);
	const box = opts.box
		? fractionBox(img.width, img.height, opts.box)
		: centerBox(img.width, img.height, `${width}:${height}`);
	const out = await scale(cropImage(img, box), { width, height });
	return {
		bytes: await encode(out, format, Number(opts.quality ?? 90)),
		type: MIME[format],
		note:
			box.width < width
				? `Enlarged from ${box.width} × ${box.height}, so it may look softer.`
				: undefined,
	};
};

export default keepProfile(social);
