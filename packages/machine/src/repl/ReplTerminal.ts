import type { SerialLink } from "./SerialLink.js";

// A terminal on the board's own REPL — the friendly one, the way a serial
// monitor shows it — over any SerialLink: what the studio's REPL panel opens
// from the browser. (The driver's RunReplTerminal does the same over its port.)

// Ctrl-C twice stops main.py (and anything it awaits).
const INTERRUPT = new Uint8Array([0x03, 0x03]);
// Ctrl-B: out of a raw REPL a session left behind (its prompt is a bare ">").
const FRIENDLY = new Uint8Array([0x02]);
// A return: a fresh prompt, the first thing the terminal shows.
const PROMPT_REQUEST = new Uint8Array([0x0d]);
// Ctrl-C clears a half-typed line, Ctrl-D at the prompt soft-resets: main.py
// plays again, as after any session.
const DETACH = new Uint8Array([0x03, 0x04]);

// How long the board gets to settle at a prompt after each step of attaching.
const SETTLE_MS = 1500;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const latin1 = new TextDecoder("latin1");

/**
 * The board's REPL as a terminal: its program stopped while it's open, what it
 * prints to `onOutput`, what's typed to `write`. `close` soft-resets the board
 * (its program plays again) and closes the link.
 */
export class ReplTerminal {

	private stopOutput: (() => void) | null = null;

	private constructor(private readonly link: SerialLink) {}

	/**
	 * Gets the board on `link` to its friendly prompt — keeping what it prints on
	 * the way (the stopped program's traceback, banners) out of the terminal —
	 * then streams it to `onOutput`. `signals`: the DTR/RTS the board wants (serialLinesFor).
	 */
	static async attach(
		link: SerialLink,
		onOutput: (data: Uint8Array) => void,
		signals: { dtr?: boolean; rts?: boolean } = {},
	): Promise<ReplTerminal> {
		const terminal = new ReplTerminal(link);
		let seen = "";
		const collect = link.onData(chunk => { seen += latin1.decode(chunk); });
		const settled = async () => {
			const start = Date.now();
			while (Date.now() - start < SETTLE_MS && !/(>>> |\r\n>)$/.test(seen)) await sleep(50);
		};

		try {
			// RTS released (it holds EN low on boards with the usual auto-program circuit).
			await link.setSignals({ dtr: false, rts: false, ...signals });
			await link.write(INTERRUPT);
			await settled();
			// Ctrl-B only if it's sitting in a raw REPL (at the friendly prompt it prints the banner again).
			if (/\r\n>$/.test(seen)) {
				seen = "";
				await link.write(FRIENDLY);
				await settled();
			}
		} catch (err) {
			await link.close();
			throw err;
		} finally {
			collect();
		}

		terminal.stopOutput = link.onData(onOutput);
		await link.write(PROMPT_REQUEST);
		return terminal;
	}

	/** What's typed — keys, Ctrl-C, a paste — to the board as it is. */
	write(data: Uint8Array): Promise<void> {
		return this.link.write(data);
	}

	/** Soft-resets the board (its program plays again) and closes the link. Never rejects. */
	async close(): Promise<void> {
		this.stopOutput?.();
		this.stopOutput = null;
		await this.link.write(DETACH).catch(() => {});
		await this.link.close();
	}

}
