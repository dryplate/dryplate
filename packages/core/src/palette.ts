// Dominant colours by median cut: keep splitting the box of pixels that is both busiest and most varied, at the median of its widest channel.
// RGBA in (canvas ImageData order); mostly transparent pixels are skipped. Biggest share first.

export type Swatch = {
	hex: string;
	rgb: [number, number, number];
	share: number;
};

// Pixels are packed as 0xRRGGBB; channel 0 is red.
const at = (p: number, c: number) => (p >> (16 - 8 * c)) & 255;

export function palette(data: Uint8ClampedArray, count: number): Swatch[] {
	const px: number[] = [];
	for (let i = 0; i < data.length; i += 4)
		if ((data[i + 3] ?? 0) >= 128)
			px.push(
				((data[i] ?? 0) << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0),
			);
	if (!px.length) return [];

	const boxes: number[][] = [px];
	while (boxes.length < count) {
		let best = -1;
		let ch = 0;
		let score = 0;
		boxes.forEach((b, i) => {
			for (let c = 0; c < 3; c++) {
				let lo = 255;
				let hi = 0;
				for (const p of b) {
					lo = Math.min(lo, at(p, c));
					hi = Math.max(hi, at(p, c));
				}
				if ((hi - lo) * b.length > score)
					[best, ch, score] = [i, c, (hi - lo) * b.length];
			}
		});
		if (best < 0) break; // every box is one colour
		const b = (boxes[best] as number[]).sort((p, q) => at(p, ch) - at(q, ch));
		// Split where the value changes, so one colour never lands in two boxes.
		const v = at(b[b.length >> 1] as number, ch);
		let m = b.findIndex((p) => at(p, ch) === v);
		if (m === 0) m = b.findIndex((p) => at(p, ch) > v);
		boxes.splice(best, 1, b.slice(0, m), b.slice(m));
	}

	return boxes
		.map((b) => {
			const rgb = [0, 1, 2].map((c) => {
				let sum = 0;
				for (const p of b) sum += at(p, c);
				return Math.round(sum / b.length);
			}) as [number, number, number];
			const hex = `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
			return { hex, rgb, share: b.length / px.length };
		})
		.sort((a, b) => b.share - a.share);
}
