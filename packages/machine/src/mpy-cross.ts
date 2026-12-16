// @henglosio/machine/mpy-cross — mpy-cross in WebAssembly (@vshymanskyy/mpy-cross-wasm),
// as compileRuntime's ModuleCompiler. Its own entry: only what compiles in the
// browser loads it (and its .wasm), not the driver.
//
// The wasm package is only a devDependency here: whoever imports this entry
// depends on it itself (the studio does). It isn't on npm — a release URL —
// and pnpm refuses such a dependency of a dependency (blockExoticSubdeps).

import { abiForMicropython, compile, preload, type AbiVersion } from "@vshymanskyy/mpy-cross-wasm";
import type { ModuleCompiler } from "./runtime/compileRuntime.js";

/** The mpy-cross-wasm release this is built against — part of BUILD_INFO's `mpyCross`. */
export const MPY_CROSS_WASM = "mpy-cross-wasm@1.2.0";

export type MpyCrossWasmOptions = {
	/**
	 * Where the .wasm of `micropython`'s ABI is served (`mpy-cross-v6.3.wasm`…),
	 * a folder URL ending in "/". Default: next to the package's module.
	 */
	wasmBase?: string;
};

/** The .mpy ABI `micropython` compiles for ("6.3"). @throws for a version too old. */
export const mpyAbi = (micropython: string): AbiVersion => abiForMicropython(micropython);

/** What BUILD_INFO's `mpyCross` says for a build compiled here, for `micropython`. */
export const mpyCrossWasmId = (micropython: string): string => `${MPY_CROSS_WASM}/${mpyAbi(micropython)}`;

/**
 * A ModuleCompiler for `micropython`. The source is compiled as a flat file
 * (the wasm's filesystem has no folders) and named `name` with -s, as
 * hio-firmware's build does — so the .mpy is the same as the native mpy-cross's.
 */
export function mpyCrossWasm(micropython: string, options: MpyCrossWasmOptions = {}): ModuleCompiler & { preload(): Promise<void> } {
	const abi = mpyAbi(micropython);
	const wasmPath = options.wasmBase ? `${options.wasmBase}mpy-cross-v${abi}.wasm` : undefined;
	const target: { abi: AbiVersion; wasmPath?: string } = wasmPath ? { abi, wasmPath } : { abi };

	const compiler = async (name: string, source: string) => {
		const result = await compile("module.py", source, { ...target, options: ["-s", name] });
		if (result.status === 0 && result.mpy) return { mpy: result.mpy };
		const message = [...result.err, ...result.out].join("\n").trim() || `mpy-cross exited with ${result.status}`;
		return { error: message.replaceAll("module.py", name) };
	};
	return Object.assign(compiler, { preload: () => preload(target) });
}
