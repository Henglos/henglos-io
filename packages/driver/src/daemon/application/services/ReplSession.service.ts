import { ReplSession as BoardRepl, REPL_BAUDRATE, ReplError, pyString } from "@henglosio/machine";
import { FrameType, parseDebug, parseFrame, type ParsedFrame } from "@henglosio/shared";
import { NodeSerialLink, type CreatePort } from "../../infrastructure/serial/NodeSerialLink.js";
import { serialLines } from "./SerialLines.js";

// The raw REPL itself (open, exec, files, close) is @henglosio/machine's — the
// same in a browser. Here: a port on this computer, and the frames of a session
// (hio/tools/repl.py) — what Play, Debug and Record exchange with the runtime.
// Frames travel as hex inside Python calls, so their ETX (0x03 = Ctrl-C) never
// reaches the wire raw.

export { REPL_BAUDRATE, ReplError };

/** What one exchange of frames got back from the runtime. */
export type ExchangeResult = {
	// Every frame the firmware answered, in order (RESPONSE and DEBUG).
	frames: ParsedFrame[];
	// The first RESPONSE among them, if any.
	response: ParsedFrame | undefined;
};

/** A session on a board's raw REPL, over a serial port of this computer. */
export class ReplSession extends BoardRepl {

	private exchangeLoaded = false;

	// Opens `path` and gets the board into the raw REPL — retrying for a few
	// seconds, since opening the port can reset the board (DTR/RTS) and the REPL
	// only answers once it booted. `createPort`: tests pass a mock.
	static async open(path: string, timeoutMs = 8000, createPort?: CreatePort): Promise<ReplSession> {
		const link = await NodeSerialLink.open(path, REPL_BAUDRATE, createPort);
		// DTR only for a native USB board, whose long answers arrive scrambled
		// without it — see serialLines.
		const signals = await serialLines(path);
		return ReplSession.connect(link, { timeoutMs, signals });
	}

	// Sends `frames` (STX..ETX, one or several back to back) to the runtime and
	// returns what it answered. See hio/tools/repl.py. An action may hold the
	// board up to a minute on purpose (WiFi Connect, HTTP Request) — same bound
	// as the hosting's RESPONSE_TIMEOUT_MS.
	async exchange(frames: Uint8Array, onDebug?: (line: string) => void, timeoutMs = 75_000): Promise<ExchangeResult> {
		if (!this.exchangeLoaded) {
			await this.exec("from hio.tools.repl import exchange");
			this.exchangeLoaded = true;
		}

		const stdout = await this.exec(`exchange(${pyString(Buffer.from(frames).toString("hex"))})`, timeoutMs);
		const match = /<<([0-9a-f]*)>>/.exec(stdout);
		if (!match) throw new ReplError(`No answer from the runtime: ${JSON.stringify(stdout)}`);

		let data: Uint8Array = Buffer.from(match[1]!, "hex");
		const result: ExchangeResult = { frames: [], response: undefined };

		for (;;) {
			const frame = parseFrame(data);
			if (!frame) break;
			data = data.subarray(frame.consumed);
			result.frames.push(frame);
			if (frame.frameType === FrameType.DEBUG) onDebug?.(parseDebug(frame.payload).message);
			else if (frame.frameType === FrameType.RESPONSE && !result.response) result.response = frame;
		}

		return result;
	}

}
