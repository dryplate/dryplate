// An ICO is a directory of images. Each entry here is a whole PNG, which every browser and Windows Vista+ reads.
export function encodeIco(
	images: { size: number; png: Uint8Array }[],
): Uint8Array<ArrayBuffer> {
	const head = 6 + 16 * images.length;
	const total = images.reduce((n, i) => n + i.png.length, head);
	const out = new Uint8Array(total);
	const v = new DataView(out.buffer);
	v.setUint16(2, 1, true); // type 1 = icon
	v.setUint16(4, images.length, true);
	let at = head;
	images.forEach(({ size, png }, n) => {
		if (size < 1 || size > 256)
			throw new Error(`ICO sizes run 1–256, not ${size}`);
		const e = 6 + 16 * n;
		// 0 means 256 in the one-byte width and height fields.
		out[e] = size % 256;
		out[e + 1] = size % 256;
		v.setUint16(e + 4, 1, true); // colour planes
		v.setUint16(e + 6, 32, true); // bits per pixel
		v.setUint32(e + 8, png.length, true);
		v.setUint32(e + 12, at, true);
		out.set(png, at);
		at += png.length;
	});
	return out;
}
