import { MpyCompileError, ReplSession, fromBase64, syncBoard, type InstallCompiler, type PackageSources } from "@henglosio/machine";
import { mpyCrossWasm } from "@henglosio/machine/mpy-cross";
import { FrameType, OutputId, parseDebug, parseFrame, parseResponse } from "@henglosio/shared/browser";
import type { IBoardBrowser } from "@henglosio/workflow";
import { getBrowserRecord } from "@/shared/api";
import type { BrowserTaskContext } from "./browserTask";
import { WebSerialLink, describePort, linesOf } from "./webSerial";

// Where scripts/sync-mpy-cross.mjs puts mpy-cross's .wasm files (public/mpy-cross/).
const WASM_BASE = "/mpy-cross/";

export type BrowserRecordOptions = {
	workflowId: string;
	board: IBoardBrowser;
	port: SerialPort;
};

/**
 * Play from the browser — what a driver's record task does, over Web Serial:
 * the workflow's components (compiled here, with mpy-cross in WebAssembly),
 * attached files and credentials put on the board (@henglosio/machine's
 * syncBoard), then its program stored there frame by frame — each answer
 * checked — and a soft reset, so the board plays it on its own.
 */
export async function recordInBrowser(options: BrowserRecordOptions, ctx: BrowserTaskContext): Promise<void> {
	const { workflowId, board, port } = options;

	ctx.progress("sync");
	const record = await getBrowserRecord(workflowId);
	ctx.signal.throwIfAborted();

	let repl: ReplSession;
	try {
		repl = await ReplSession.connect(await WebSerialLink.open(port), { signals: linesOf(port) });
	} catch (err) {
		throw new Error(
			`Couldn't open ${describePort(port)}: ${err instanceof Error ? err.message : String(err)}. ` +
			"Is it open somewhere else — another tab, a serial monitor, a driver?",
		);
	}

	// A cancel closes the REPL under what's running, which then fails.
	const onAbort = () => { void repl.close(false).catch(() => {}); };
	ctx.signal.addEventListener("abort", onAbort, { once: true });
	let restart = false;
	try {
		await syncBoard(
			repl,
			{ ...record.install, files: record.install.files.map(file => ({ ...file, data: fromBase64(file.data) })) },
			sourcesOf(record.sources),
			compilerFor(board.micropython, ctx),
			{ info: ctx.info, progress: ctx.progress },
		);

		const frames = record.frames.map(fromBase64);
		for (const [i, frame] of frames.entries()) {
			ctx.signal.throwIfAborted();
			ctx.progress("record", Math.round((i / frames.length) * 100));
			checkAnswer(await repl.exchangeFrames(frame), i, frames.length, ctx);
		}
		ctx.progress("record", 100);

		restart = true;
		ctx.info(`Recorded ${frames.length} frame(s) — the board plays the workflow on its own now.`);
	} finally {
		ctx.signal.removeEventListener("abort", onAbort);
		// A finished recording restarts the board, so it plays right away.
		await repl.close(restart).catch(() => {});
	}
}

// The runtime's answer to frame `i`: SUCCESS, or why the board refused it —
// the same checks as a driver's record task.
function checkAnswer(answer: Uint8Array, i: number, total: number, ctx: BrowserTaskContext): void {
	let response = null;
	for (let data = answer; ;) {
		const frame = parseFrame(data);
		if (!frame) break;
		data = data.subarray(frame.consumed);
		if (frame.frameType === FrameType.RESPONSE && !response) response = parseResponse(frame.payload);
		else if (frame.frameType === FrameType.DEBUG) ctx.log("stdout", `board: ${parseDebug(frame.payload).message}`);
	}

	if (!response) throw new Error(`No answer for frame ${i + 1}/${total}`);
	if (response.id === OutputId.ACTION_NOT_FOUND) {
		throw new Error(
			`The board doesn't have the action of frame ${i + 1}/${total} — its component didn't load ` +
			"(see the log), or the board's runtime is older than the component needs: compile and flash the workflow again.",
		);
	}
	if (response.id !== OutputId.SUCCESS) {
		throw new Error(`The board refused frame ${i + 1}/${total} (command 0x${response.commandId.toString(16)}, id 0x${response.id.toString(16)})`);
	}
}

// The components' sources the hosting sent: by "name@version", then path in the package.
function sourcesOf(sources: Record<string, Record<string, string>>): PackageSources {
	return {
		read: async (component, file) => sources[`${component.name}@${component.version}`]?.[file] ?? null,
	};
}

// mpy-cross in WebAssembly, for the board's MicroPython — the .mpy version is its header's.
function compilerFor(micropython: string, ctx: BrowserTaskContext): InstallCompiler {
	return {
		compile: async (modules) => {
			const compiler = mpyCrossWasm(micropython, { wasmBase: WASM_BASE });
			const mpy = new Map<string, Uint8Array>();
			const errors: string[] = [];
			for (const mod of modules) {
				ctx.signal.throwIfAborted();
				const result = await compiler(mod.name, mod.source);
				if ("mpy" in result) mpy.set(mod.name, result.mpy);
				else errors.push(result.error);
			}
			if (errors.length > 0) {
				for (const error of errors) ctx.log("stderr", error);
				throw new MpyCompileError(`${errors.length} component module(s) didn't compile.`);
			}
			const version = mpy.values().next().value?.[1] ?? 0;
			return { version, mpy };
		},
	};
}
