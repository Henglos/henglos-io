import { fromBase64, toBase64 } from "./base64.js";
import type { StepChannel } from "./StepChannel.js";
import {
	PROTOCOL,
	type BoardInput,
	type FlashInput,
	type MachineMessage,
	type PlatformInput,
	type StepInput,
	type StepName,
} from "./protocol.js";

/** Where a step's output goes in a task's log. */
export type LogStream = "stdout" | "stderr" | "info";

/** What a step reports to: the task it runs for. */
export type StepContext = {
	readonly signal: AbortSignal;
	log(stream: LogStream, line: string): void;
	progress(phase: string, pct?: number): void;
};

/** A step that failed or was refused: `id` says what (build_failed, device_unavailable…), the message why. */
export class StepError extends Error {
	constructor(readonly id: string, message: string) {
		super(message);
		this.name = "StepError";
	}
}

/** Where a machine sees what it was given. */
export type MachinePaths = {
	board: string;
	platform: string;
	/** The cache kept between builds. */
	cache: string;
};

/** What every step works on — the paths are the machine's to fill in. */
export type StepJob = {
	board: Omit<BoardInput, "path">;
	platform: Omit<PlatformInput, "path">;
	options: Record<string, string>;
};

/**
 * What a flash's step asks of whoever writes the board: the method it's written
 * by (serial, uf2), the bytes through it, and letting go of it. A refusal throws
 * an error with an `id` (method_unsupported, device_unavailable…).
 */
export interface StepBroker {
	/** Sets `method` up for connection `id`; `toMachine` sends the board's bytes back. Resolves to the connection. */
	request(id: number, method: string, options: Record<string, unknown>, toMachine: (data: Uint8Array) => void): Promise<Record<string, unknown>>;
	/** What the step sent through connection `id`. */
	bytes(id: number, data: Uint8Array): void;
	release(id: number): Promise<void>;
}

/**
 * Where a build's files go — a folder (the driver), memory (a browser). `path`
 * is relative and "/"-separated, already checked to stay inside.
 */
export interface BuildOutput {
	/** Empties it: a build replaces what was there. */
	clear(): Promise<void>;
	/** `data` for `path` — after what came for it before, when `append`. */
	write(path: string, data: Uint8Array, append: boolean): Promise<void>;
}

export type BuildResult = { buildId: string; frozen: boolean; modules: number };
export type CompileResult = { mpyCross: string; mpy: Map<string, Uint8Array>; errors: Map<string, string> };

type Handlers = Partial<Record<MachineMessage["type"], (message: MachineMessage, channel: StepChannel) => Promise<void> | void>>;

/**
 * A build machine: where a board's steps run — prepare, build, flash, compile.
 * Each step is hio-firmware, started in the machine and talked to over a line
 * of JSON messages (see protocol.ts). The steps are written here, once: a
 * runtime (Docker, a local process…) only says how to start one — open().
 */
export abstract class Machine {

	/** Where this machine sees the board, the platform and the cache. */
	abstract readonly paths: MachinePaths;

	/** Starts hio-firmware in the machine, and the channel to it. A cancel (ctx.signal) must end it. */
	protected abstract open(ctx: StepContext): Promise<StepChannel>;

	/** The machine isn't needed for now: the runtime may stop it. */
	async release(): Promise<void> {}

	/** The board's prepare, unless it already succeeded (or `force`). Resolves to its mpy-cross, in the machine. */
	async prepare(job: StepJob, ctx: StepContext, options: { force?: boolean } = {}): Promise<{ mpyCross: string }> {
		const value = await this.drive<{ mpy_cross: string }>("prepare", { ...this.input(job), force: options.force ?? false }, ctx);
		return { mpyCross: value.mpy_cross };
	}

	/**
	 * Builds the runtime — frozen into a firmware when the board's script has a
	 * build — into `output`, emptied first.
	 */
	async build(job: StepJob, output: BuildOutput, ctx: StepContext): Promise<BuildResult> {
		await output.clear();
		const started = new Set<string>();

		const value = await this.drive<{ build_id: string; frozen: boolean; modules: number }>("build", this.input(job), ctx, {
			file: async (message) => {
				if (message.type !== "file") return;
				const file = buildPath(message.path);
				if (!file) throw new StepError("protocol", `The build sent a file outside its folder: ${message.path}`);
				const append = started.has(file);
				started.add(file);
				await output.write(file, fromBase64(message.data), append);
			},
		});
		return { buildId: value.build_id, frozen: value.frozen, modules: value.modules };
	}

	/** Has the board's script write its firmware, through `broker`. */
	async flash(job: StepJob, flash: FlashInput, broker: StepBroker, ctx: StepContext): Promise<void> {
		await this.drive("flash", { ...this.input(job), flash }, ctx, {
			request: async (message, channel) => {
				if (message.type !== "request") return;
				const { id } = message;
				try {
					const connection = await broker.request(id, message.method, message.options ?? {}, (data) => {
						channel.send({ type: "bytes", id, data: toBase64(data) });
					});
					channel.send({ id, ok: true, connection });
				} catch (err) {
					channel.send({ id, ok: false, error: refusal(err) });
				}
			},
			bytes: (message) => {
				if (message.type === "bytes") broker.bytes(message.id, fromBase64(message.data));
			},
			release: async (message, channel) => {
				if (message.type !== "release") return;
				try {
					await broker.release(message.id);
					channel.send({ id: message.id, ok: true });
				} catch (err) {
					channel.send({ id: message.id, ok: false, error: refusal(err) });
				}
			},
		});
	}

	/** Compiles `modules` with the board's mpy-cross. A module that doesn't compile is in `errors`. */
	async compile(job: StepJob, modules: { name: string; source: string }[], ctx: StepContext): Promise<CompileResult> {
		const value = await this.drive<{ mpy_cross: string; mpy: Record<string, string>; errors: Record<string, string> }>(
			"compile", { ...this.input(job), modules }, ctx,
		);
		return {
			mpyCross: value.mpy_cross,
			mpy: new Map(Object.entries(value.mpy).map(([name, data]) => [name, fromBase64(data)])),
			errors: new Map(Object.entries(value.errors)),
		};
	}

	private input(job: StepJob): StepInput {
		return {
			board: { ...job.board, path: this.paths.board },
			platform: { ...job.platform, path: this.paths.platform },
			cache: this.paths.cache,
			options: job.options,
		};
	}

	// Every step: start, then its messages until the result — the log and the
	// phases to the task, the rest to the step's own handlers. A message the step
	// has no handler for is a broken protocol, not something to skip.
	private async drive<T>(step: StepName, input: StepInput, ctx: StepContext, handlers: Handlers = {}): Promise<T> {
		ctx.signal.throwIfAborted();
		const channel = await this.open(ctx);
		channel.send({ type: "start", protocol: PROTOCOL, step, input });

		try {
			for await (const message of channel.messages) {
				switch (message.type) {
					case "log":
						ctx.log("stdout", message.data);
						break;
					case "phase":
						ctx.progress(message.phase);
						break;
					case "result":
						return message.value as T;
					case "error":
						throw new StepError(message.id, message.message);
					default: {
						const handle = handlers[message.type];
						if (!handle) throw new StepError("protocol", `The ${step} step sent "${message.type}", which it has no use for.`);
						await handle(message, channel);
					}
				}
			}
		} finally {
			channel.close();
		}

		ctx.signal.throwIfAborted();
		const code = await channel.exit.catch(() => -1);
		throw new StepError(`${step}_failed`, `The ${step} step ended without a result (exit code ${code}) — see the log above.`);
	}

}

/**
 * A build's file path, made "/"-separated and relative — null when it would
 * leave the build's folder (absolute, "..", a drive letter) or names none.
 */
export function buildPath(path: string): string | null {
	if (/^[a-zA-Z]:/.test(path) || path.startsWith("/") || path.startsWith("\\")) return null;
	const parts = path.split(/[\\/]/).filter(part => part !== "" && part !== ".");
	if (!parts.length || parts.includes("..")) return null;
	return parts.join("/");
}

// What the step is told when the broker can't: the error's id when it has one.
function refusal(err: unknown): { id: string; message: string } {
	const id = err && typeof err === "object" && typeof (err as { id?: unknown }).id === "string" ? (err as { id: string }).id : "driver_error";
	return { id, message: err instanceof Error ? err.message : String(err) };
}
