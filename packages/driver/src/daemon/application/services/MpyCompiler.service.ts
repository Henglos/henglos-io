import { createHash } from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { injectable } from "tsyringe";
import { BUILD_INFO, type BuildInfo } from "@henglosio/machine";
import type { StepContext } from "@henglosio/machine";
import { MpyCompileError, MpyCompilerUnavailable, type InstallCompiler, type MpyCompiled, type MpyModule } from "@henglosio/machine";
import { createLogger } from "../../infrastructure/logger/Logger.js";
import { WorkflowMachines } from "./WorkflowMachines.service.js";
import { WorkflowService } from "./WorkflowService.service.js";

const log = createLogger("mpy");

// Compiles what a session installs on the board (see BoardInstaller) to .mpy
// with the board's own mpy-cross — the one its firmware script's prepare
// returned, so the bytecode always matches its MicroPython (a fork's too). It
// lives in the board's build machine, so it runs there (the compile step), and
// only for what isn't cached here yet: the cache is keyed by that mpy-cross (the
// build's BUILD_INFO says which), so a Play with nothing new starts no machine.

// The modules, what they compile to, and the errors: @henglosio/machine's
// (syncBoard compiles with them — the browser's mpy-cross too).
export { MpyCompileError, MpyCompilerUnavailable, type MpyCompiled, type MpyModule };

/** What BoardInstaller compiles with — MpyCompiler for a workflow, or a fake in tests. */
export type ModuleCompiler = InstallCompiler;

/**
 * Compiles MicroPython modules to .mpy with the board's mpy-cross, in the
 * workflow's build container — cached by content in ~/.henglos/io/driver/mpy-cache.
 */
@injectable()
export class MpyCompiler {

	private readonly cacheDir = path.join(os.homedir(), ".henglos", "io", "driver", "mpy-cache");
	// One compile at a time per workflow: they share its build machine.
	private readonly running = new Map<string, Promise<unknown>>();

	constructor(
		private readonly machines: WorkflowMachines,
		private readonly workflows: WorkflowService,
	) {}

	/** A compiler bound to `workflowId`'s board. */
	forWorkflow(workflowId: string): ModuleCompiler {
		return { compile: (modules) => this.compile(workflowId, modules) };
	}

	/**
	 * `modules` as .mpy. Throws MpyCompileError with mpy-cross's message (a
	 * syntax error), MpyCompilerUnavailable when the workflow wasn't compiled.
	 */
	async compile(workflowId: string, modules: MpyModule[]): Promise<MpyCompiled> {

		const info = await this.buildInfo(workflowId);
		const mpy = new Map<string, Uint8Array>();
		const missing: MpyModule[] = [];

		for (const module of modules) {
			const hit = await fs.readFile(this.cached(info.mpyCross, module)).catch(() => null);
			if (hit) mpy.set(module.name, new Uint8Array(hit));
			else missing.push(module);
		}

		if (missing.length > 0) {
			for (const [name, data] of await this.serialized(workflowId, () => this.inMachine(workflowId, missing))) {
				mpy.set(name, data);
			}
		}

		const first = mpy.values().next().value;
		return { version: first?.[1] ?? 0, mpy };

	}

	// Which mpy-cross the workflow's build was made with — none: not compiled here.
	private async buildInfo(workflowId: string): Promise<BuildInfo> {
		const file = path.join(this.workflows.buildPath(workflowId), BUILD_INFO);
		const info = await fs.readFile(file, "utf-8").then(text => JSON.parse(text) as Partial<BuildInfo>, () => null);
		if (!info?.mpyCross) throw new MpyCompilerUnavailable("The workflow isn't compiled on this driver — its components are compiled with the board's mpy-cross, which a compile prepares.");
		return info as BuildInfo;
	}

	private cached(mpyCross: string, module: MpyModule): string {
		const key = createHash("sha256").update(`${mpyCross}\0${module.name}\0${module.source}`).digest("hex");
		return path.join(this.cacheDir, `${key}.mpy`);
	}

	private async serialized<T>(workflowId: string, fn: () => Promise<T>): Promise<T> {
		const before = this.running.get(workflowId) ?? Promise.resolve();
		const next = before.catch(() => {}).then(fn);
		this.running.set(workflowId, next);
		try {
			return await next;
		} finally {
			if (this.running.get(workflowId) === next) this.running.delete(workflowId);
		}
	}

	// The compile step in the workflow's build machine, and what it compiled cached here.
	private async inMachine(workflowId: string, modules: MpyModule[]): Promise<Map<string, Uint8Array>> {
		// Only a machine made by a compile: making one here would prepare the board
		// (minutes) in the middle of a Play.
		if (!await this.machines.exists(workflowId)) {
			throw new MpyCompilerUnavailable("The workflow's build machine isn't on this driver — compile the workflow again.");
		}

		const quiet: StepContext & { info(line: string): void } = {
			signal: new AbortController().signal,
			log: (_stream, line) => log.debug(line.trimEnd()),
			info: (line) => log.debug(line),
			progress: () => {},
		};
		const { machine, job } = await this.machines.open(workflowId, quiet);
		let result;
		try {
			result = await machine.compile(job, modules, quiet);
		} finally {
			await machine.release();
		}

		if (result.errors.size > 0) throw new MpyCompileError([...result.errors.values()].join("\n"));

		await fs.mkdir(this.cacheDir, { recursive: true });
		const compiled = new Map<string, Uint8Array>();
		for (const module of modules) {
			const data = result.mpy.get(module.name);
			if (data === undefined) throw new MpyCompileError(`${module.name}: the compile left no .mpy for it.`);
			compiled.set(module.name, data);
			// Keyed by the mpy-cross that compiled it — a newer prepare's, should it differ from the build's.
			await fs.writeFile(this.cached(result.mpyCross, module), data).catch(() => {});
		}
		return compiled;

	}

}
