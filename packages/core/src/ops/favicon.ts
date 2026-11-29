import { decode, encode, flattenOnWhite, scale } from "../codec";
import { encodeIco } from "../ico";
import { padSquare, parseBackground, targetSize } from "../pixels";
import type { Op } from "../types";
import { zipStore } from "../zip";

// The set a site needs today: a multi-size ICO for /favicon.ico, Apple's home-screen icon, and the two sizes Chrome asks the manifest for.
export const ICO_SIZES = [16, 32, 48];
export const PNG_SIZES = {
	"apple-touch-icon.png": 180,
	"icon-192.png": 192,
	"icon-512.png": 512,
};
const LARGEST = 512;
// Twice the largest icon is plenty of detail, and keeps a 12 MP photo from becoming a 16 MP square.
const WORK_EDGE = LARGEST * 2;

export const TAGS = `<link rel="icon" href="/favicon.ico">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
`;

const favicon: Op = async (input, opts) => {
	let img = await decode(input);
	const { width: w, height: h } = img;
	if (Math.max(w, h) > WORK_EDGE) {
		const [tw, th] = targetSize(w, h, {
			width: String(WORK_EDGE),
			height: String(WORK_EDGE),
		});
		img = await scale(img, { width: tw, height: th });
	}
	const square = padSquare(
		img,
		parseBackground(opts.background ?? "transparent"),
	);
	const at = (size: number) => scale(square, { width: size, height: size });
	const png = async (size: number) => encode(await at(size), "png");

	const ico = encodeIco(
		await Promise.all(
			ICO_SIZES.map(async (size) => ({ size, png: await png(size) })),
		),
	);
	const pngs = await Promise.all(
		Object.entries(PNG_SIZES).map(async ([name, size]) => {
			// iOS fills a transparent home-screen icon with black, so Apple's gets white behind it instead.
			const pixels = await at(size);
			const flat = name.startsWith("apple") ? flattenOnWhite(pixels) : pixels;
			return { name, bytes: await encode(flat, "png") };
		}),
	);

	const name = (opts.name ?? "").trim().slice(0, 45);
	const colour = opts.background === "black" ? "#000000" : "#ffffff";
	const manifest = {
		...(name ? { name, short_name: name } : {}),
		icons: [192, 512].map((s) => ({
			src: `/icon-${s}.png`,
			sizes: `${s}x${s}`,
			type: "image/png",
		})),
		theme_color: colour,
		background_color: colour,
		display: "standalone",
	};
	const text = (s: string) => new TextEncoder().encode(s);

	const notes = [
		w !== h ? `Padded to a square from ${w} × ${h}.` : "",
		Math.max(w, h) < LARGEST
			? `Your image is ${Math.max(w, h)} px, so the 512 px icon is enlarged and may look soft.`
			: "",
	].filter(Boolean);
	return {
		bytes: zipStore([
			{ name: "favicon.ico", bytes: ico },
			...pngs,
			{
				name: "site.webmanifest",
				bytes: text(`${JSON.stringify(manifest, null, 2)}\n`),
			},
			{ name: "favicon-tags.html", bytes: text(TAGS) },
		]),
		type: "application/zip",
		note: notes.join(" ") || undefined,
	};
};

export default favicon;
