// A tar archive's files, read with no Node in it — an npm package (.tgz) in the
// browser. ustar only (what npm packs): the name is the header's prefix/name;
// pax and GNU long-name headers are skipped with their data.

const BLOCK = 512;
const decoder = new TextDecoder();

function field(header: Uint8Array, start: number, length: number): string {
	const bytes = header.subarray(start, start + length);
	const end = bytes.indexOf(0);
	return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

/**
 * The regular files of a tar archive, by path ("/"-separated, as archived —
 * an npm package's start with "package/"). Folders and links are left out.
 */
export function readTar(tar: Uint8Array): Map<string, Uint8Array> {
	const files = new Map<string, Uint8Array>();

	for (let offset = 0; offset + BLOCK <= tar.length;) {
		const header = tar.subarray(offset, offset + BLOCK);
		const name = field(header, 0, 100);
		if (!name) break;                                      // the zero blocks that end it

		const size = parseInt(field(header, 124, 12).trim() || "0", 8);
		const type = String.fromCharCode(header[156] ?? 0);
		const prefix = field(header, 345, 155);
		const body = offset + BLOCK;

		// "0" or NUL: a regular file. Anything else (folders, links, pax "x"/"g",
		// GNU "L") isn't one of the package's files.
		if (type === "0" || type === "\0") {
			files.set(prefix ? `${prefix}/${name}` : name, tar.slice(body, body + size));
		}
		offset = body + Math.ceil(size / BLOCK) * BLOCK;
	}

	return files;
}

/** `data` un-gzipped — DecompressionStream, in browsers and Node 18+. */
export async function gunzip(data: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** An npm package's files (.tgz), by path inside the package — "package/" taken off. */
export async function readPackage(tgz: Uint8Array): Promise<Map<string, Uint8Array>> {
	const files = new Map<string, Uint8Array>();
	for (const [path, data] of readTar(await gunzip(tgz))) {
		const slash = path.indexOf("/");
		if (slash > 0) files.set(path.slice(slash + 1), data);
	}
	return files;
}
