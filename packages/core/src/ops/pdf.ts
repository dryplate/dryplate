import { decode, encode, flattenOnWhite, sniff } from "../codec";
import { decodedAsSrgb } from "../heic";
import {
	jpegEnd,
	jpegOrientation,
	jpegSegments,
	stripJpeg,
	u16,
} from "../metadata";
import { layout, type PdfImage, type PdfPage, writePdf } from "../pdf";
import { readProfile } from "../profile";
import type { Op } from "../types";

// Baseline, extended and progressive Huffman JPEGs in grey or RGB: every PDF reader decodes these as they are.
const PLAIN_SOF = new Set([0xc0, 0xc1, 0xc2]);

function plainJpeg(b: Uint8Array) {
	if (sniff(b) !== "jpeg" || jpegEnd(b) === undefined) return undefined;
	for (const { marker, payload: p } of jpegSegments(b)) {
		if (marker < 0xc0 || marker > 0xcf || [0xc4, 0xc8, 0xcc].includes(marker))
			continue;
		const [height, width, comps] = [u16(p, 1), u16(p, 3), p[5]];
		const ok = PLAIN_SOF.has(marker) && p[0] === 8 && height && width;
		return ok && (comps === 1 || comps === 3)
			? { width, height, gray: comps === 1 }
			: undefined;
	}
	return undefined;
}

// A profile is a nicety: a browser without CompressionStream (PNG profiles) still gets a PDF.
const profileOf = (b: Uint8Array) =>
	decodedAsSrgb(b) ? undefined : readProfile(b).catch(() => undefined);

async function deflate(raw: Uint8Array<ArrayBuffer>) {
	const piped = new Blob([raw])
		.stream()
		.pipeThrough(new CompressionStream("deflate"));
	return new Uint8Array(await new Response(piped).arrayBuffer());
}

async function toImage(
	b: Uint8Array<ArrayBuffer>,
): Promise<{ image: PdfImage; orientation: number; converted: boolean }> {
	const jpeg = plainJpeg(b);
	// JPGs go in untouched (metadata stripped), so a page holds exactly the photo that was dropped.
	if (jpeg)
		return {
			image: {
				...jpeg,
				filter: "DCTDecode",
				bytes: stripJpeg(b),
				icc: jpeg.gray ? undefined : await profileOf(b),
			},
			orientation: jpegOrientation(b),
			converted: false,
		};
	const icc = await profileOf(b);
	const img = flattenOnWhite(await decode(b));
	const { width, height } = img;
	// PNG is often a screenshot or scan with text, so keep every pixel: raw RGB, zlib-packed.
	if (sniff(b) === "png") {
		const rgb = new Uint8Array(width * height * 3);
		for (let i = 0, o = 0; i < img.data.length; i += 4, o += 3)
			rgb.set(img.data.subarray(i, i + 3), o);
		return {
			image: {
				width,
				height,
				gray: false,
				filter: "FlateDecode",
				bytes: await deflate(rgb),
				icc,
			},
			orientation: 1,
			converted: false,
		};
	}
	// HEIC, WebP, AVIF and unusual JPEGs (CMYK, arithmetic): PDF can't hold them, so they become JPEG.
	return {
		image: {
			width,
			height,
			gray: false,
			filter: "DCTDecode",
			bytes: await encode(img, "jpeg", 90),
			icc,
		},
		orientation: 1,
		converted: true,
	};
}

const pdf: Op = async (input, opts, all = [input]) => {
	const pages: PdfPage[] = [];
	let converted = 0;
	// One at a time: 50 decoded phone photos at once would not fit in a phone's memory.
	for (const b of all) {
		const { image, orientation, converted: c } = await toImage(b);
		if (c) converted++;
		pages.push({ ...layout(image, orientation, opts), image, orientation });
	}
	return {
		bytes: writePdf(pages),
		type: "application/pdf",
		note: converted
			? `${converted === 1 ? "1 image was" : `${converted} images were`} stored as JPEG, the format PDF takes for photos. JPG and PNG pages keep every pixel.`
			: undefined,
	};
};

export default pdf;
