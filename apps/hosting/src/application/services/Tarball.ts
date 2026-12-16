import { gunzipSync } from "node:zlib";

/** One file of an npm tarball (.tgz) — ustar headers, 512-byte blocks — as text. */
export function readTarEntry(tgz: Buffer, wanted: string): string | null {
	const tar = gunzipSync(tgz);
	const text = (start: number, length: number) => tar.toString("utf-8", start, start + length).replace(/\0.*$/s, "");

	for (let offset = 0; offset + 512 <= tar.length;) {
		const name = text(offset, 100);
		if (!name) return null;                                // two zero blocks end the archive
		const prefix = text(offset + 345, 155);
		const size = parseInt(text(offset + 124, 12).trim() || "0", 8);
		const body = offset + 512;
		if ((prefix ? `${prefix}/${name}` : name) === wanted) return tar.toString("utf-8", body, body + size);
		offset = body + Math.ceil(size / 512) * 512;
	}
	return null;
}
