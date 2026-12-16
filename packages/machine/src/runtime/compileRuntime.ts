import type { BuildOutput } from "../Machine.js";
import { BUILD_INFO, type BuildInfo } from "../protocol.js";

/**
 * Compiles one module to .mpy — mpy-cross, wherever it runs (WebAssembly in
 * the browser). `name`: the path tracebacks on the board show (hio/core.py).
 */
export type ModuleCompiler = (name: string, source: string) => Promise<{ mpy: Uint8Array } | { error: string }>;

/** The platform's runtime, as its package has it (manifest.yaml's `runtime`). */
export type RuntimeSource = {
	/** The runtime's packages: folders of .py files, compiled to .mpy. */
	packages: string[];
	/** Copied to the board as they are (main.py, boot.py…). */
	files: string[];
	/** The platform package's files, by path inside it ("/"-separated). */
	entries: Map<string, Uint8Array>;
};

/** What compileRuntime did. */
export type RuntimeBuild = { modules: number; files: number };

/** A module of the runtime didn't compile — `errors`: mpy-cross's, by module. */
export class RuntimeCompileError extends Error {
	constructor(readonly errors: Map<string, string>) {
		super([...errors].map(([name, error]) => `${name}: ${error}`).join("\n"));
		this.name = "RuntimeCompileError";
	}
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/**
 * The runtime as .mpy files — the build hio-firmware makes for a board with no
 * build of its own (pipeline.py's build), without a build machine:
 *
 *   build.json               which mpy-cross compiled it (`mpyCross`), for MicroPython `micropython`
 *   <package>/**.mpy         every .py of each runtime package, __pycache__ left out —
 *                            with an __init__.py where the package has none
 *   main.py, boot.py…        the runtime's files, as they are
 *
 * The same layout, so installWorkflow installs either. `mpyCross` names the
 * compiler (a hash, or e.g. "mpy-cross-wasm@1.2.0/6.3").
 *
 * @throws RuntimeCompileError when a module doesn't compile; Error when a
 * package or file isn't in the platform.
 */
export async function compileRuntime(
	runtime: RuntimeSource,
	target: { micropython: string; mpyCross: string },
	compile: ModuleCompiler,
	output: BuildOutput,
	onModule?: (name: string, index: number, total: number) => void,
): Promise<RuntimeBuild> {
	const modules = runtimeModules(runtime);
	const errors = new Map<string, string>();
	const compiled: [string, Uint8Array][] = [];

	for (const [index, module] of modules.entries()) {
		onModule?.(module.name, index, modules.length);
		const result = await compile(module.name, module.source);
		if ("error" in result) errors.set(module.name, result.error);
		else compiled.push([`${module.name.slice(0, -3)}.mpy`, result.mpy]);
	}
	if (errors.size > 0) throw new RuntimeCompileError(errors);

	const files: [string, Uint8Array][] = runtime.files.map(file => {
		const path = file.replace(/\\/g, "/");
		const data = runtime.entries.get(path);
		if (!data) throw new Error(`The platform's runtime file ${path} isn't in its package.`);
		return [path, data];
	});

	// Only once everything compiled: a failed compile leaves the last build as it was.
	await output.clear();
	const info: BuildInfo = { mpyCross: target.mpyCross, micropython: target.micropython };
	await output.write(BUILD_INFO, encoder.encode(JSON.stringify(info, null, 2)), false);
	for (const [path, data] of [...compiled, ...files]) await output.write(path, data, false);

	return { modules: compiled.length, files: files.length };
}

/** The runtime's modules to compile, in order: each package's .py files, sorted, plus a missing __init__.py. */
export function runtimeModules(runtime: RuntimeSource): { name: string; source: string }[] {
	const modules: { name: string; source: string }[] = [];

	for (const pkg of runtime.packages) {
		const prefix = `${pkg}/`;
		const names = [...runtime.entries.keys()]
			.filter(path => path.startsWith(prefix) && path.endsWith(".py") && !path.split("/").includes("__pycache__"))
			.sort(byPythonWalk);
		if (names.length === 0) throw new Error(`The platform's runtime package ${pkg}/ isn't in its package.`);

		// A package without __init__.py (henglosio, a namespace on the host) is a
		// regular one on the board — not relying on MicroPython's namespace support.
		if (!names.includes(`${prefix}__init__.py`)) modules.push({ name: `${prefix}__init__.py`, source: "" });
		for (const name of names) modules.push({ name, source: decoder.decode(runtime.entries.get(name)) });
	}

	return modules.sort((a, b) => byPythonWalk(a.name, b.name));
}

// pipeline.py's python_files order: each folder's entries sorted by name, depth first.
function byPythonWalk(a: string, b: string): number {
	const left = a.split("/");
	const right = b.split("/");
	for (let i = 0; i < Math.min(left.length, right.length); i++) {
		if (left[i] !== right[i]) return left[i]! < right[i]! ? -1 : 1;
	}
	return left.length - right.length;
}
