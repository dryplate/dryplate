import { concat } from "./metadata";

// A minimal PDF: one image per page and nothing else. PDF readers decode JPEG (DCTDecode) and
// zlib (FlateDecode) themselves, so a JPEG goes in byte for byte and nothing is re-compressed.

export type PdfImage = {
	// Stored pixels, before any EXIF turn.
	width: number;
	height: number;
	gray: boolean;
	filter: "DCTDecode" | "FlateDecode";
	bytes: Uint8Array;
	icc?: Uint8Array;
};

export type PdfPage = {
	// Points (1/72 inch).
	width: number;
	height: number;
	image: PdfImage;
	// Where the upright image lands, in points from the bottom-left corner.
	box: { x: number; y: number; width: number; height: number };
	// EXIF orientation of the stored pixels (1 = upright).
	orientation: number;
};

// EXIF orientation → matrix taking the image's unit square to the upright one. PDF puts the
// image's top row at y = 1, so these follow from where each stored corner must end up.
export const ORIENT_MATRIX: Record<number, number[]> = {
	1: [1, 0, 0, 1, 0, 0],
	2: [-1, 0, 0, 1, 1, 0],
	3: [-1, 0, 0, -1, 1, 1],
	4: [1, 0, 0, -1, 0, 1],
	5: [0, -1, -1, 0, 1, 1],
	6: [0, -1, 1, 0, 0, 1],
	7: [0, 1, 1, 0, 0, 0],
	8: [0, 1, -1, 0, 1, 0],
};

// Paper sizes in points (1/72 inch).
export const PAPER: Record<string, [number, number]> = {
	a4: [595.28, 841.89],
	letter: [612, 792],
};
// Half an inch: room for a printer's edge without shrinking the photo much.
export const MARGIN: Record<string, number> = { none: 0, small: 36 };
// "Fit" pages show the image at its pixel size at 100% zoom (96 px per inch). Readers cap pages at 200 inches.
const PT_PER_PX = 0.75;
const MAX_PAGE = 14400;

export function layout(
	image: { width: number; height: number },
	orientation: number,
	opts: Record<string, string | undefined>,
): Omit<PdfPage, "image" | "orientation"> {
	const turned = orientation >= 5 && orientation <= 8;
	const [iw, ih] = turned
		? [image.height, image.width]
		: [image.width, image.height];
	const m = MARGIN[opts.margin ?? "small"] ?? 0;
	let width: number;
	let height: number;
	if (opts.size === "fit") {
		const s = Math.min(PT_PER_PX, (MAX_PAGE - 2 * m) / Math.max(iw, ih));
		[width, height] = [iw * s + 2 * m, ih * s + 2 * m];
	} else {
		const [a, b] = PAPER[opts.size ?? "a4"] ?? (PAPER.a4 as [number, number]);
		// Each page turns to suit its image, as a printer would.
		[width, height] = iw > ih ? [b, a] : [a, b];
	}
	const s = Math.min((width - 2 * m) / iw, (height - 2 * m) / ih);
	const [bw, bh] = [iw * s, ih * s];
	return {
		width,
		height,
		box: { x: (width - bw) / 2, y: (height - bh) / 2, width: bw, height: bh },
	};
}

const num = (x: number) => String(Math.round(x * 100) / 100);
const same = (a: Uint8Array, b: Uint8Array) =>
	a.length === b.length && a.every((v, i) => v === b[i]);

export function writePdf(pages: PdfPage[]): Uint8Array<ArrayBuffer> {
	const enc = new TextEncoder();
	const parts: Uint8Array[] = [];
	const offsets: number[] = [];
	let size = 0;
	const push = (b: Uint8Array | string) => {
		const bytes = typeof b === "string" ? enc.encode(b) : b;
		parts.push(bytes);
		size += bytes.length;
	};
	const obj = (id: number, dict: string, stream?: Uint8Array) => {
		offsets[id] = size;
		if (!stream) return push(`${id} 0 obj\n${dict}\nendobj\n`);
		push(`${id} 0 obj\n<<${dict} /Length ${stream.length}>>\nstream\n`);
		push(stream);
		push("\nendstream\nendobj\n");
	};

	push("%PDF-1.4\n");
	// A comment of high bytes tells transfer tools the file is binary.
	push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

	// 1 is the catalog and 2 the page tree, written last once the kids are known.
	let next = 3;
	const kids: number[] = [];
	const profiles: { icc: Uint8Array; id: number }[] = [];
	for (const p of pages) {
		const [page, contents, image] = [next, next + 1, next + 2];
		next += 3;
		kids.push(page);
		const { image: img, box } = p;
		let colour = img.gray ? "/DeviceGray" : "/DeviceRGB";
		const icc = img.icc;
		if (icc && !img.gray) {
			// A batch of phone photos shares one profile; store it once.
			let found = profiles.find((x) => same(x.icc, icc));
			if (!found) {
				found = { icc, id: next++ };
				profiles.push(found);
				obj(found.id, " /N 3 /Alternate /DeviceRGB", icc);
			}
			colour = `[/ICCBased ${found.id} 0 R]`;
		}
		const m = ORIENT_MATRIX[p.orientation] ?? ORIENT_MATRIX[1];
		const draw = `q ${num(box.width)} 0 0 ${num(box.height)} ${num(box.x)} ${num(box.y)} cm ${m?.join(" ")} cm /Im0 Do Q`;
		obj(
			page,
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.width)} ${num(p.height)}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${contents} 0 R >>`,
		);
		obj(contents, "", enc.encode(draw));
		obj(
			image,
			` /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace ${colour} /BitsPerComponent 8 /Filter /${img.filter}`,
			img.bytes,
		);
	}
	obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
	obj(
		2,
		`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`,
	);

	const xref = size;
	const rows = offsets
		.slice(1, next)
		.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`);
	// No /Info dictionary: nothing about the person or their device goes in the file.
	push(
		`xref\n0 ${next}\n0000000000 65535 f \n${rows.join("")}trailer\n<< /Size ${next} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
	);
	return concat(parts);
}
