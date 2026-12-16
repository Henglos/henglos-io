import { MemoryBuild, RuntimeCompileError, compileRuntime, readPackage } from "@henglosio/machine";
import { mpyCrossWasm, mpyCrossWasmId } from "@henglosio/machine/mpy-cross";
import type { IBoardBrowser } from "@henglosio/workflow";
import { getBrowserPlatform, getBrowserRuntime } from "@/shared/api";
import type { BrowserTaskContext } from "./browserTask";

// Where scripts/sync-mpy-cross.mjs puts mpy-cross's .wasm files (public/mpy-cross/).
const WASM_BASE = "/mpy-cross/";

/** A workflow compiled in the browser: its build, and what it was compiled from. */
export type BrowserBuild = { build: MemoryBuild; platform: string; micropython: string; modules: number };

// The last build of each workflow, in this page: a Flash right after a Compile reuses it.
const builds = new Map<string, BrowserBuild>();

/** The last build of `workflowId` in this page, when it's still for `micropython`. */
export const lastBrowserBuild = (workflowId: string, micropython: string): BrowserBuild | null => {
	const last = builds.get(workflowId);
	return last && last.micropython === micropython ? last : null;
};

/**
 * Compiles the workflow's runtime in the browser: its platform's packages to
 * .mpy with mpy-cross in WebAssembly, for the board's MicroPython — the build
 * a driver makes for a board without a firmware build of its own, the same
 * bytes. The workflow itself isn't in it: like a driver's build, its program
 * goes to the board with a session.
 */
export async function compileInBrowser(workflowId: string, board: IBoardBrowser, ctx: BrowserTaskContext): Promise<BrowserBuild> {
	ctx.progress("sync");
	const [runtime, tarball] = await Promise.all([getBrowserRuntime(workflowId), getBrowserPlatform(workflowId)]);
	ctx.signal.throwIfAborted();
	ctx.info(`Platform ${runtime.version}: compiling its runtime (${runtime.packages.join(", ")}) for MicroPython ${board.micropython}, here in the browser.`);

	const entries = await readPackage(tarball);
	const compiler = mpyCrossWasm(board.micropython, { wasmBase: WASM_BASE });
	await compiler.preload();

	ctx.progress("build", 0);
	const build = new MemoryBuild();
	const started = Date.now();
	let result;
	try {
		result = await compileRuntime(
			{ packages: runtime.packages, files: runtime.files, entries },
			{ micropython: board.micropython, mpyCross: mpyCrossWasmId(board.micropython) },
			async (name, source) => {
				ctx.signal.throwIfAborted();
				return compiler(name, source);
			},
			build,
			(_name, index, total) => ctx.progress("build", Math.round((index / total) * 100)),
		);
	} catch (err) {
		if (err instanceof RuntimeCompileError) {
			for (const [name, error] of err.errors) ctx.log("stderr", `${name}: ${error}`);
			throw new Error(`${err.errors.size} module(s) of the runtime didn't compile.`);
		}
		throw err;
	}

	ctx.progress("build", 100);
	ctx.info(`Built the runtime: ${result.modules} modules and ${result.files} file(s) in ${Date.now() - started}ms.`);

	const out: BrowserBuild = { build, platform: runtime.version, micropython: board.micropython, modules: result.modules };
	builds.set(workflowId, out);
	return out;
}
