import { ReplSession } from "@henglosio/machine";
import { WebSerialLink, linesOf } from "./webSerial";

// A board reached from the browser is held by one thing at a time — the REPL,
// a file operation, a flash — as a driver holds a port: Web Serial opens a
// port once, and the board takes one conversation. What wants it while it's
// held fails at once, saying what has it.

const holders = new Map<SerialPort, string>();

/** Holds `port` for `what` ("the REPL"…) — what lets it go. Throws when something else has it. */
export function holdBoard(port: SerialPort, what: string): () => void {
	const holder = holders.get(port);
	if (holder) throw new Error(`${holder[0]!.toUpperCase()}${holder.slice(1)} has the board — close it first.`);
	holders.set(port, what);
	return () => { if (holders.get(port) === what) holders.delete(port); };
}

/**
 * Runs `run` on the board's raw REPL, `port` held meanwhile: its program stops
 * while it runs, and plays again after (a soft reset).
 */
export async function withBoardRepl<T>(port: SerialPort, what: string, run: (repl: ReplSession) => Promise<T>): Promise<T> {
	const release = holdBoard(port, what);
	try {
		const link = await WebSerialLink.open(port);
		const repl = await ReplSession.connect(link, { signals: linesOf(port) });
		try {
			return await run(repl);
		} finally {
			await repl.close(true);
		}
	} finally {
		release();
	}
}
