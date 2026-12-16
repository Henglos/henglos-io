import readline from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { MachineMessage, StepChannel } from "@henglosio/machine";

export type { StepChannel };

/**
 * A StepChannel over a process's stdin and stdout: one JSON object per line.
 * A line that isn't one ends the messages with an error — the step's stdout is
 * the channel's alone, so it's a broken step, not noise to skip.
 */
export function lineChannel(stdin: Writable, stdout: Readable, exit: Promise<number>): StepChannel {
	const lines = readline.createInterface({ input: stdout, crlfDelay: Infinity });
	stdin.on("error", () => {});  // a step that's gone: its stdin breaks, the messages tell why
	return {
		messages: (async function* () {
			for await (const line of lines) {
				if (!line.trim()) continue;
				let message: unknown;
				try {
					message = JSON.parse(line);
				} catch {
					throw new Error(`The step wrote something that isn't a message: ${line.slice(0, 200)}`);
				}
				if (!message || typeof message !== "object" || typeof (message as { type?: unknown }).type !== "string") {
					throw new Error(`The step sent a message without a type: ${line.slice(0, 200)}`);
				}
				yield message as MachineMessage;
			}
		})(),
		send: (message) => {
			if (!stdin.writableEnded && !stdin.destroyed) stdin.write(`${JSON.stringify(message)}\n`);
		},
		close: () => {
			if (!stdin.writableEnded && !stdin.destroyed) stdin.end();
		},
		exit,
	};
}
