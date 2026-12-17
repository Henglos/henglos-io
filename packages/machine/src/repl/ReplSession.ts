import { toBase64 } from "../base64.js";
import type { SerialLink } from "./SerialLink.js";

// How a board's MicroPython is talked to: through its USB REPL, in raw mode
// (the protocol mpremote uses — see packages/hio-system/scripts/repl_link.py
// for the reference implementation).
//
//   open    Ctrl-C (stops main.py), Ctrl-A -> "raw REPL; CTRL-B to exit\r\n>",
//           then Ctrl-D -> "soft reboot\r\n" + the banner again: a clean heap
//           (in raw mode a soft reset runs boot.py, not main.py)
//   exec    code + Ctrl-D -> "OK" + stdout + \x04 + stderr + \x04 + ">"
//   close   Ctrl-B (normal REPL) + Ctrl-D (soft reset: main.py runs again)

/**
 * The REPL's own UART speed on MicroPython's ports — fixed, unrelated to
 * whatever baud the workflow configures for anything else.
 */
export const REPL_BAUDRATE = 115200;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const bytes = (text: string) => encoder.encode(text);

const RAW_REPL_BANNER = bytes("raw REPL; CTRL-B to exit\r\n>");
const PROMPT = bytes(">");
const EOT = new Uint8Array([0x04]);
// What a soft reset prints first ("MPY: soft reboot" on recent ports), and how
// long boot.py may take before the raw REPL is back.
const SOFT_REBOOT = bytes("soft reboot\r\n");
const SOFT_RESET_TIMEOUT_MS = 5000;

// Raw REPL reads its input without flow control: written in small pieces,
// with a pause between them, so the board's input buffer never overflows.
const WRITE_CHUNK = 256;
const WRITE_PAUSE_MS = 10;

// Raw bytes of one file write per line of the upload command (base64 on the wire).
const FILE_CHUNK = 512;

/** The board's REPL failed or didn't answer — `stderr`, when there is one, is what the board printed. */
export class ReplError extends Error {
	constructor(message: string, readonly stderr?: string) {
		super(message);
		this.name = "ReplError";
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms));
}

const toHex = (data: Uint8Array) => [...data].map(byte => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => new Uint8Array((hex.match(/../g) ?? []).map(pair => Number.parseInt(pair, 16)));

/** A JSON string is a valid Python str literal — for paths, hex, base64. */
export function pyString(text: string): string {
	return JSON.stringify(text);
}

export type ReplOptions = {
	/** How long the board gets to answer (it may be booting: opening the port can reset it). */
	timeoutMs?: number;
	/** DTR/RTS to set before talking — see the driver's serialLines. */
	signals?: { dtr?: boolean; rts?: boolean };
};

/**
 * A session on a board's raw REPL (the protocol is above), over an open
 * SerialLink at REPL_BAUDRATE: run code, write and remove files.
 */
export class ReplSession {

	private buffer: Uint8Array = new Uint8Array(0);
	private waiter: (() => void) | undefined;
	private readonly stop: () => void;

	/** Use connect(): it gets the board into the raw REPL first. */
	constructor(protected readonly link: SerialLink) {
		this.stop = link.onData((chunk) => {
			this.buffer = concat(this.buffer, chunk);
			this.waiter?.();
		});
	}

	/**
	 * Gets the board on `link` into the raw REPL — retrying until `timeoutMs`,
	 * since the REPL only answers once the board booted. Closes the link when it can't.
	 */
	static async connect<T extends ReplSession>(
		this: new (link: SerialLink) => T,
		link: SerialLink,
		options: ReplOptions = {},
	): Promise<T> {
		const session = new this(link);
		try {
			// RTS released (it holds EN low on boards with the usual auto-program
			// circuit — a permanent reset); DTR as the caller says.
			await link.setSignals({ dtr: false, rts: false, ...options.signals });
			await session.enterRaw(options.timeoutMs ?? 8000);
		} catch (err) {
			await session.closeLink();
			throw err;
		}
		return session;
	}

	private async enterRaw(timeoutMs: number): Promise<void> {
		const deadline = Date.now() + timeoutMs;
		while (Date.now() < deadline) {
			// Ctrl-C twice stops main.py (and anything it awaits).
			await this.write(bytes("\r\x03"));
			await sleep(100);
			await this.write(bytes("\r\x03"));
			await sleep(100);
			this.buffer = new Uint8Array(0);
			await this.write(bytes("\r\x01"));
			try {
				await this.readUntil(RAW_REPL_BANNER, 1000);
			} catch {
				// not answering yet — still booting, or busy; try again
				continue;
			}
			await this.softReset();
			return;
		}
		throw new ReplError("The board didn't answer on its REPL — is MicroPython running on it?");
	}

	// Ctrl-C stops main.py but keeps all it made — and what runs here next (an
	// install, a record, a file write) would only get what's left: a
	// MemoryError on a board whose program holds a lot. Ctrl-D at the raw
	// REPL's empty prompt soft-resets it — the heap emptied, boot.py run, not
	// main.py — and lands back in the raw REPL. Same as mpremote's.
	private async softReset(): Promise<void> {
		await this.write(EOT);
		await this.readUntil(SOFT_REBOOT, SOFT_RESET_TIMEOUT_MS);
		await this.readUntil(RAW_REPL_BANNER, SOFT_RESET_TIMEOUT_MS);
	}

	/** Runs `code` on the board and returns what it printed. Throws ReplError with the board's traceback if it raised. */
	async exec(code: string, timeoutMs = 10000): Promise<string> {
		const data = bytes(code);
		for (let i = 0; i < data.length; i += WRITE_CHUNK) {
			await this.write(data.subarray(i, i + WRITE_CHUNK));
			await sleep(WRITE_PAUSE_MS);
		}
		await this.write(EOT);

		const ok = decoder.decode(await this.readExactly(2, timeoutMs));
		if (ok !== "OK") throw new ReplError(`Unexpected raw REPL answer: ${JSON.stringify(ok)}`);

		const stdout = decoder.decode((await this.readUntil(EOT, timeoutMs)).subarray(0, -1));
		const stderr = decoder.decode((await this.readUntil(EOT, timeoutMs)).subarray(0, -1));
		await this.readUntil(PROMPT, timeoutMs);

		if (stderr.trim()) throw new ReplError(stderr.trim().split("\n").at(-1) ?? "error on the board", stderr);
		return stdout;
	}

	// ── Board info ────────────────────────────────────────────────────────────

	/** The .mpy version the board's MicroPython imports: [version, sub-version]. Null on a build without .mpy support. */
	async mpyVersion(): Promise<[number, number] | null> {
		const out = await this.exec("import sys\nprint(getattr(sys.implementation, '_mpy', -1))");
		const value = Number.parseInt(out.trim().split("\n").at(-1) ?? "", 10);
		if (!Number.isFinite(value) || value < 0) return null;
		return [value & 0xff, (value >> 8) & 0x3];
	}

	// ── Files ─────────────────────────────────────────────────────────────────

	/** Deletes `path` on the board — file or folder, recursively. Missing is fine. */
	async remove(path: string): Promise<void> {
		await this.exec([
			"import os",
			"def _rm(p):",
			"    try: s = os.stat(p)",
			"    except OSError: return",
			"    if s[0] & 0x4000:",
			"        for n in os.listdir(p): _rm(p + '/' + n)",
			"        os.rmdir(p)",
			"    else: os.remove(p)",
			`_rm(${pyString(path)})`,
		].join("\n"), 30000);
	}

	/**
	 * Deletes everything on the board's filesystem — every file and folder in
	 * its working directory ("/", or "/flash" on a pyboard): what a full erase
	 * leaves, for a board whose firmware write doesn't touch its filesystem
	 * (a UF2 copy). Resolves to how many entries were removed.
	 */
	async clearFiles(): Promise<number> {
		const out = await this.exec([
			"import os",
			"def _rm(p):",
			"    if os.stat(p)[0] & 0x4000:",
			"        for n in os.listdir(p): _rm(p + '/' + n)",
			"        os.rmdir(p)",
			"    else: os.remove(p)",
			"_d = os.getcwd().rstrip('/')",
			"_n = os.listdir(_d or '/')",
			"for n in _n: _rm(_d + '/' + n)",
			"print(len(_n))",
		].join("\n"), 60000);
		return Number.parseInt(out.trim().split("\n").at(-1) ?? "0", 10) || 0;
	}

	/** Creates every folder in `paths` (parents first). Existing ones are fine. */
	async mkdirs(paths: string[]): Promise<void> {
		if (paths.length === 0) return;
		await this.exec([
			"import os",
			`for p in ${JSON.stringify(paths)}:`,
			"    try: os.mkdir(p)",
			"    except OSError: pass",
		].join("\n"));
	}

	/**
	 * Writes `data` to `path` on the board (its folder must exist). The time it
	 * may take grows with the size — base64 over the REPL, ~4 KB a second.
	 */
	async writeFile(path: string, data: Uint8Array): Promise<void> {
		const lines = [
			"from binascii import a2b_base64 as _b",
			`_f = open(${pyString(path)}, 'wb')`,
		];
		for (let i = 0; i < data.length; i += FILE_CHUNK) {
			lines.push(`_f.write(_b(${pyString(toBase64(data.subarray(i, i + FILE_CHUNK)))}))`);
		}
		lines.push("_f.close()");
		await this.exec(lines.join("\n"), Math.max(30000, data.length / 4));
	}

	// ── Session frames ────────────────────────────────────────────────────────

	/**
	 * Sends `frames` (STX..ETX, one or several back to back) to the runtime
	 * (hio/tools/repl.py) and resolves to the bytes it answered — frames for
	 * the caller to parse. They travel as hex inside a Python call, so their
	 * ETX (0x03 = Ctrl-C) never reaches the wire raw. An action may hold the
	 * board up to a minute on purpose (WiFi Connect, HTTP Request).
	 *
	 * @throws ReplError when the runtime isn't on the board (flash it) or doesn't answer.
	 */
	async exchangeFrames(frames: Uint8Array, timeoutMs = 75_000): Promise<Uint8Array> {
		if (!this.exchangeLoaded) {
			try {
				await this.exec("from hio.tools.repl import exchange");
			} catch (err) {
				if (err instanceof ReplError && /ImportError|no module named/i.test(err.message)) {
					throw new ReplError("The board has no HenglosIO runtime — flash the workflow first.", err.stderr);
				}
				throw err;
			}
			this.exchangeLoaded = true;
		}

		const stdout = await this.exec(`exchange(${pyString(toHex(frames))})`, timeoutMs);
		const match = /<<([0-9a-f]*)>>/.exec(stdout);
		if (!match) throw new ReplError(`No answer from the runtime: ${JSON.stringify(stdout)}`);
		return fromHex(match[1]!);
	}

	private exchangeLoaded = false;

	// ── Closing ───────────────────────────────────────────────────────────────

	/** Leaves the raw REPL. `restart`: soft reset, so main.py runs again (and plays the stored program, if there's one). */
	async close(restart = true): Promise<void> {
		try {
			await this.write(bytes("\r\x02"));
			if (restart) {
				await sleep(50);
				await this.write(EOT);
				await sleep(200);
			}
		} catch {
			// the port may already be gone — closing it is what matters
		}
		await this.closeLink();
	}

	// ── Port ──────────────────────────────────────────────────────────────────

	protected write(data: Uint8Array): Promise<void> {
		return this.link.write(data);
	}

	private async closeLink(): Promise<void> {
		this.stop();
		await this.link.close();
	}

	// Waits until the buffer holds `marker`; returns everything up to and
	// including it, and keeps what came after.
	private readUntil(marker: Uint8Array, timeoutMs: number): Promise<Uint8Array> {
		return new Promise((resolve, reject) => {
			const check = () => {
				const index = indexOf(this.buffer, marker);
				if (index < 0) return false;
				const end = index + marker.length;
				const head = this.buffer.slice(0, end);
				this.buffer = this.buffer.slice(end);
				done();
				resolve(head);
				return true;
			};

			const timer = setTimeout(() => {
				done();
				reject(new ReplError(`Timed out waiting for the board (${JSON.stringify(decoder.decode(marker))})`));
			}, timeoutMs);

			// Only clears its own waiter — never one a later read registered.
			const done = () => {
				clearTimeout(timer);
				if (this.waiter === check) this.waiter = undefined;
			};

			if (!check()) this.waiter = check;
		});
	}

	private async readExactly(count: number, timeoutMs: number): Promise<Uint8Array> {
		const deadline = Date.now() + timeoutMs;
		while (this.buffer.length < count) {
			const remaining = deadline - Date.now();
			if (remaining <= 0) throw new ReplError("Timed out waiting for the board");
			await this.nextData(remaining);
		}
		const head = this.buffer.slice(0, count);
		this.buffer = this.buffer.slice(count);
		return head;
	}

	// Resolves on the next chunk of data, or after `timeoutMs`.
	private nextData(timeoutMs: number): Promise<void> {
		return new Promise(resolve => {
			const done = () => {
				clearTimeout(timer);
				if (this.waiter === done) this.waiter = undefined;
				resolve();
			};
			const timer = setTimeout(done, timeoutMs);
			this.waiter = done;
		});
	}

}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
	if (!a.length) return b.slice();
	const out = new Uint8Array(a.length + b.length);
	out.set(a, 0);
	out.set(b, a.length);
	return out;
}

function indexOf(haystack: Uint8Array, needle: Uint8Array): number {
	outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
		for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
		return i;
	}
	return -1;
}
