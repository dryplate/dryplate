import { decode, encode, MIME, sniff } from "../codec";
import { keepProfile } from "../profile";
import type { Op } from "../types";

export type Rgb = [number, number, number];

// "#rgb" or "#rrggbb"; anything else is white, the usual background.
export function hexRgb(s: string | undefined): Rgb {
	const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s ?? "");
	const hex = m?.[1] ?? "fff";
	const full = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
	const n = Number.parseInt(full, 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Turns pixels near `key` clear. `tolerance` and `feather` are percent of the largest colour distance: within
// tolerance is fully clear, then alpha ramps back up over `feather`. Soft pixels have the key colour taken back out
// of them, so a dark logo cut from white keeps no pale fringe. With `edges`, only background reachable
// from the image's border goes, so the same colour inside the subject (eyes, highlights, white text) stays.
export function keyOut(
	img: ImageData,
	key: Rgb,
	tolerance: number,
	feather: number,
	edges: boolean,
): ImageData {
	const { width: w, height: h, data: d } = img;
	const n = w * h;
	const max = 255 * Math.sqrt(3);
	const lo = (tolerance / 100) * max;
	const hi = lo + (feather / 100) * max;
	// How opaque each pixel should become: 0 within tolerance, 1 past the feather.
	const keep = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		const p = i * 4;
		const dist = Math.hypot(
			(d[p] as number) - key[0],
			(d[p + 1] as number) - key[1],
			(d[p + 2] as number) - key[2],
		);
		keep[i] = dist <= lo ? 0 : dist >= hi ? 1 : (dist - lo) / (hi - lo);
	}
	if (edges) {
		// Flood fill from every border pixel that isn't fully kept; anything not reached stays as it is.
		const seen = new Uint8Array(n);
		const queue = new Int32Array(n);
		let tail = 0;
		const push = (i: number) => {
			if (seen[i] || (keep[i] as number) >= 1) return;
			seen[i] = 1;
			queue[tail++] = i;
		};
		for (let x = 0; x < w; x++) {
			push(x);
			push((h - 1) * w + x);
		}
		for (let y = 0; y < h; y++) {
			push(y * w);
			push(y * w + w - 1);
		}
		for (let head = 0; head < tail; head++) {
			const i = queue[head] as number;
			// Only spread from clear pixels: the feathered rim is the edge of the background, not a path through it.
			if ((keep[i] as number) > 0) continue;
			const x = i % w;
			if (x > 0) push(i - 1);
			if (x < w - 1) push(i + 1);
			if (i >= w) push(i - w);
			if (i < n - w) push(i + w);
		}
		for (let i = 0; i < n; i++) if (!seen[i]) keep[i] = 1;
	}
	for (let i = 0; i < n; i++) {
		const ramp = keep[i] as number;
		// ponytail: edge pixels mixed past the feather stay opaque, a faint halo; estimating the foreground from
		// inner neighbours would clear it if users ask.
		if (ramp >= 1) continue;
		const p = i * 4;
		if (!ramp) {
			d[p + 3] = 0;
			continue;
		}
		// Soft pixels: the smallest alpha that explains the pixel as some colour laid over the key (GIMP's
		// colour-to-alpha), eased to opaque across the feather so the subject's own colours aren't thinned.
		let least = 0;
		for (let c = 0; c < 3; c++) {
			const v = d[p + c] as number;
			const k = key[c as 0 | 1 | 2];
			const room = v > k ? 255 - k : k;
			if (room) least = Math.max(least, Math.abs(v - k) / room);
		}
		const a = least + (1 - least) * ramp;
		// Undo the blend with the key colour: v = a·fg + (1 − a)·key. Uint8ClampedArray clamps.
		for (let c = 0; c < 3; c++)
			d[p + c] = ((d[p + c] as number) - (1 - a) * key[c as 0 | 1 | 2]) / a;
		d[p + 3] = (d[p + 3] as number) * a;
	}
	return img;
}

// Options: `colour` "#rrggbb" (white), `tolerance` and `feather` 0–100 (10, 10), `everywhere` to also clear the colour
// inside the subject, `format` png or webp. JPEG has no transparency, so it never comes out as JPEG.
const transparent: Op = async (input, opts) => {
	const pct = (v: string | undefined, dflt: number) => {
		const x = Number(v ?? dflt);
		return Math.min(100, Math.max(0, Number.isFinite(x) ? x : dflt));
	};
	const img = keyOut(
		await decode(input),
		hexRgb(opts.colour),
		pct(opts.tolerance, 10),
		pct(opts.feather, 10),
		!opts.everywhere,
	);
	const format =
		opts.format === "webp" || (!opts.format && sniff(input) === "webp")
			? "webp"
			: "png";
	return {
		bytes: await encode(img, format, Number(opts.quality ?? 90)),
		type: MIME[format],
	};
};

export default keepProfile(transparent);
