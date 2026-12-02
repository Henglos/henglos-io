// An image the user picked, as the 1-bit PBM a `type: file` config with
// `image: { format: "pbm" }` stores — what a monochrome display draws as is.
//
// PBM P4: "P4\n<width> <height>\n", then rows of ceil(width / 8) bytes, the
// leftmost pixel in the top bit — MONO_HLSB, the bitmap layout the board's
// framebuf draws. A set bit is a lit pixel.
//
// An animation (`animated`) is one PBM too: its frames stacked top to
// bottom, with how many and how long each shows in a comment —
// "P4\n# hio-anim frames=12 delays=100,80,…\n<width> <height × frames>\n"
// (ms; one value when they're all the same). Display's Animate reads it a
// frame at a time.

export type Pbm = {
	width: number;
	/** All of it — frames × each frame's height. */
	height: number;
	rows: Uint8Array;
	/** 1 for a still image. */
	frames: number;
	/** ms each frame shows — [] when the file doesn't say. */
	delays: number[];
};

/** Lit pixels: the image's minority tone — a dark logo on white lights the logo; a light one on black, too. */
const THRESHOLD = 128;

/** The most frames an animation keeps — the board reads its header (the delays) in 1 KB. */
const MAX_FRAMES = 150;

/** A GIF's frame of 0–10 ms shows for 100 ms in every browser — the same on the board. */
const MIN_GIF_DELAY = 20;
const DEFAULT_DELAY = 100;

type Size = { width: number; height: number };

/** Fit inside the screen, keeping the proportions — never enlarged. */
function fit(width: number, height: number, maxWidth: number, maxHeight: number): Size {
	const scale = Math.min(1, maxWidth / width, maxHeight / height);
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Each pixel's luminance, `source` drawn at `size` — transparent ones are background (null). */
function luminances(source: CanvasImageSource, { width, height }: Size): (number | null)[] {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d")!;
	context.drawImage(source, 0, 0, width, height);
	const { data } = context.getImageData(0, 0, width, height);
	const out: (number | null)[] = [];
	for (let i = 0; i < data.length; i += 4) {
		out.push(data[i + 3]! < 128 ? null : 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!);
	}
	return out;
}

/**
 * The frames' rows, stacked — lit pixels the minority tone of all of them
 * together, so it doesn't flip from one frame to the next.
 */
function toRows(frames: (number | null)[][], { width, height }: Size): Uint8Array {
	let sum = 0, counted = 0;
	for (const frame of frames) {
		for (const value of frame) {
			if (value === null) continue;
			sum += value;
			counted++;
		}
	}
	const lightImage = counted === 0 || sum / counted >= THRESHOLD;

	const rowBytes = Math.ceil(width / 8);
	const rows = new Uint8Array(rowBytes * height * frames.length);
	frames.forEach((frame, index) => {
		const offset = index * rowBytes * height;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const value = frame[y * width + x];
				if (value === null || value === undefined) continue;
				const lit = lightImage ? value < THRESHOLD : value >= THRESHOLD;
				if (lit) rows[offset + y * rowBytes + (x >> 3)]! |= 0x80 >> (x & 7);
			}
		}
	});
	return rows;
}

export async function imageToPbm(file: Blob, maxWidth: number, maxHeight: number): Promise<{ pbm: Pbm; bytes: Uint8Array }> {
	const image = await createImageBitmap(file);
	const size = fit(image.width, image.height, maxWidth, maxHeight);
	const frame = luminances(image, size);
	image.close();
	const pbm: Pbm = { ...size, rows: toRows([frame], size), frames: 1, delays: [] };
	return { pbm, bytes: encodePbm(pbm) };
}

/**
 * An animated image (GIF, animated WebP/PNG) as an animation PBM: every
 * frame — as the browser composes it — fitted, in 1 bit, with its timing.
 * When they don't all fit `maxBytes` (or MAX_FRAMES), every other one (or
 * every third…) is kept, each showing for as long as the ones it stands for.
 * A still image comes out as a 1-frame animation.
 */
export async function animationToPbm(file: Blob, maxWidth: number, maxHeight: number, maxBytes: number): Promise<{ pbm: Pbm; bytes: Uint8Array; dropped: number }> {

	if (typeof ImageDecoder === "undefined") {
		throw new Error("this browser can't read animations — try Chrome or Edge, or attach a sprite sheet (.pbm)");
	}
	const type = file.type || "image/gif";
	if (!await ImageDecoder.isTypeSupported(type)) throw new Error(`${type} isn't an animation this browser reads`);

	const decoder = new ImageDecoder({ data: new Uint8Array(await file.arrayBuffer()), type });
	try {
		// The track (its frame count) is known once `tracks` is ready — and
		// every frame once the data is all read.
		await decoder.tracks.ready;
		await decoder.completed;

		// Every frame, fitted, as luminances (small: at most maxWidth × maxHeight
		// each) — then the ones that fit are picked. Decoded until the decoder
		// has no more: frameCount alone can come short.
		let size: Size | null = null;
		const decoded: { frame: (number | null)[]; delay: number }[] = [];
		for (let index = 0; ; index++) {
			let image: VideoFrame;
			try {
				({ image } = await decoder.decode({ frameIndex: index, completeFramesOnly: true }));
			} catch (err) {
				if (index > 0) break;
				throw err;
			}
			size ??= fit(image.displayWidth, image.displayHeight, maxWidth, maxHeight);
			// VideoFrame.duration is in µs — null when the file doesn't say.
			const ms = image.duration === null ? DEFAULT_DELAY : Math.round(image.duration / 1000);
			decoded.push({ frame: luminances(image, size), delay: ms < MIN_GIF_DELAY ? DEFAULT_DELAY : Math.min(ms, 60000) });
			image.close();
		}
		if (!size) throw new Error("it has no frames");

		// How many fit: the rows of each, under maxBytes (the header aside).
		// The others merged into the one before, so the whole lasts as long.
		const frameBytes = Math.ceil(size.width / 8) * size.height;
		const fits = Math.max(1, Math.min(MAX_FRAMES, Math.floor((maxBytes - 64 - MAX_FRAMES * 6) / frameBytes)));
		const step = Math.ceil(decoded.length / fits);
		const frames: (number | null)[][] = [];
		const delays: number[] = [];
		decoded.forEach(({ frame, delay }, index) => {
			if (index % step === 0) {
				frames.push(frame);
				delays.push(delay);
			} else {
				delays[delays.length - 1]! += delay;
			}
		});

		const pbm: Pbm = {
			width: size.width,
			height: size.height * frames.length,
			rows: toRows(frames, size),
			frames: frames.length,
			delays: delays.map(delay => Math.min(delay, 65535)),
		};
		return { pbm, bytes: encodePbm(pbm), dropped: decoded.length - frames.length };
	} finally {
		decoder.close();
	}

}

export function encodePbm({ width, height, rows, frames, delays }: Pbm): Uint8Array {
	const same = delays.length > 0 && delays.every(delay => delay === delays[0]);
	const comment = frames > 1 || delays.length > 0
		? `# hio-anim frames=${frames}${delays.length ? ` delays=${same ? delays[0] : delays.join(",")}` : ""}\n`
		: "";
	const header = new TextEncoder().encode(`P4\n${comment}${width} ${height}\n`);
	const out = new Uint8Array(header.length + rows.length);
	out.set(header);
	out.set(rows, header.length);
	return out;
}

/** A P4 PBM's size, rows and — an animation's — frames and timing. Null when it isn't one. */
export function decodePbm(bytes: Uint8Array): Pbm | null {
	// Header: "P4", whitespace, width, whitespace, height, one whitespace — "#" comments in between.
	const text = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 1100)));
	if (!text.startsWith("P4")) return null;
	const fields: number[] = [];
	const comments: string[] = [];
	let index = 2;
	while (fields.length < 2 && index < text.length) {
		const char = text[index]!;
		if (char === "#") {
			const end = text.indexOf("\n", index);
			if (end < 0) return null;
			comments.push(text.slice(index + 1, end).trim());
			index = end;
		} else if (char >= "0" && char <= "9") {
			const match = /^\d+/.exec(text.slice(index))!;
			fields.push(Number(match[0]));
			index += match[0].length;
			continue;
		}
		index++;
	}
	if (fields.length < 2 || index >= text.length) return null;
	const [width, height] = fields as [number, number];
	const start = index + 1;
	const rows = bytes.subarray(start, start + Math.ceil(width / 8) * height);
	if (width < 1 || height < 1 || rows.length !== Math.ceil(width / 8) * height) return null;

	let frames = 1;
	let delays: number[] = [];
	const animation = comments.map(comment => comment.split(/\s+/)).find(words => words[0] === "hio-anim");
	for (const word of animation?.slice(1) ?? []) {
		const [key, value = ""] = word.split("=");
		if (key === "frames") frames = Math.max(1, Number(value) || 1);
		if (key === "delays") delays = value.split(",").filter(Boolean).map(Number);
	}
	if (height % frames) frames = 1;
	return { width, height, rows, frames, delays };
}

/** Frame `frame` of the PBM drawn on `canvas`, `scale` px a pixel — lit in `on`, the rest in `off`. */
export function drawPbm(canvas: HTMLCanvasElement, { width, height, rows, frames }: Pbm, scale: number, on: string, off: string, frame = 0): void {
	const frameHeight = height / frames;
	canvas.width = width * scale;
	canvas.height = frameHeight * scale;
	const context = canvas.getContext("2d")!;
	context.fillStyle = off;
	context.fillRect(0, 0, canvas.width, canvas.height);
	context.fillStyle = on;
	const rowBytes = Math.ceil(width / 8);
	const offset = frame * rowBytes * frameHeight;
	for (let y = 0; y < frameHeight; y++) {
		for (let x = 0; x < width; x++) {
			if (rows[offset + y * rowBytes + (x >> 3)]! & (0x80 >> (x & 7))) context.fillRect(x * scale, y * scale, scale, scale);
		}
	}
}

/** How long frame `frame` shows, ms. */
export function frameDelay({ delays }: Pbm, frame: number): number {
	if (!delays.length) return DEFAULT_DELAY;
	return Math.max(10, delays[Math.min(frame, delays.length - 1)]!);
}
