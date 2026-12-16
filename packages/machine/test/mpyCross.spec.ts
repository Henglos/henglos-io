import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { MemoryBuild, compileRuntime, runtimeModules, type RuntimeSource } from "../src/index.js";
import { mpyAbi, mpyCrossWasm, mpyCrossWasmId } from "../src/mpy-cross.js";

const encode = (text: string) => new TextEncoder().encode(text);

// The real mpy-cross in WebAssembly, in Node.
const compiler = mpyCrossWasm("1.29.0");

describe("mpyCrossWasm", () => {

	test("1.23+ compiles for ABI 6.3, named in BUILD_INFO", () => {
		expect(mpyAbi("1.29.0")).toBe("6.3");
		expect(mpyAbi("v1.22.2")).toBe("6.2");
		expect(mpyCrossWasmId("1.29.0")).toBe("mpy-cross-wasm@1.2.0/6.3");
	});

	test("compiles a module to a .mpy v6, named as given", async () => {
		const result = await compiler("hio/system/core.py", "def f(x):\n    return x + 1\n");
		if (!("mpy" in result)) throw new Error(result.error);
		// 'M', the .mpy version.
		expect([...result.mpy.subarray(0, 2)]).toEqual([0x4d, 6]);
		// -s: the source name the board's tracebacks show.
		expect(Buffer.from(result.mpy).includes("hio/system/core.py")).toBe(true);
	});

	test("a syntax error is the module's error, under its name", async () => {
		const result = await compiler("hio/bad.py", "def (:\n");
		expect("error" in result && result.error).toMatch(/hio\/bad\.py[\s\S]*SyntaxError/);
	});

	test("compiles the runtime end to end", async () => {
		const build = new MemoryBuild();
		const source: RuntimeSource = {
			packages: ["hio"],
			files: ["main.py"],
			entries: new Map([["hio/core.py", encode("A = 1\n")], ["main.py", encode("import hio\n")]]),
		};
		await compileRuntime(source, { micropython: "1.29.0", mpyCross: mpyCrossWasmId("1.29.0") }, compiler, build);
		expect((await build.list()).sort()).toEqual(["build.json", "hio/__init__.mpy", "hio/core.mpy", "main.py"]);
	});

});

// Byte for byte what the native mpy-cross of the same MicroPython makes — what
// a Docker build of the board makes. Run with MPY_CROSS (a native 1.29
// mpy-cross, e.g. `uvx --from mpy-cross==1.29.0.post2 mpy-cross`'s) and
// HIO_PLATFORM (a platform's folder: hio/, henglosio/ — an installed one).
const native = process.env["MPY_CROSS"];
const platform = process.env["HIO_PLATFORM"];

describe.skipIf(!native || !platform)("the same .mpy as the native mpy-cross", () => {

	test("every module of the platform's runtime", async () => {
		const entries = new Map<string, Uint8Array>();
		const walk = (dir: string, rel = "") => {
			for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
				const child = rel ? `${rel}/${entry.name}` : entry.name;
				if (entry.isDirectory()) walk(dir, child);
				else entries.set(child, new Uint8Array(fs.readFileSync(path.join(dir, child))));
			}
		};
		walk(platform!);

		const modules = runtimeModules({ packages: ["hio", "henglosio"], files: [], entries });
		expect(modules.length).toBeGreaterThan(10);

		const work = fs.mkdtempSync(path.join(os.tmpdir(), "hio-mpy-"));
		try {
			for (const module of modules) {
				const input = path.join(work, "in.py");
				const output = path.join(work, "out.mpy");
				fs.writeFileSync(input, module.source);
				const run = spawnSync(native!, ["-o", output, "-s", module.name, input], { encoding: "utf-8" });
				expect(run.status, run.stderr).toBe(0);

				const wasm = await compiler(module.name, module.source);
				if (!("mpy" in wasm)) throw new Error(wasm.error);
				expect(Buffer.from(wasm.mpy).equals(fs.readFileSync(output)), module.name).toBe(true);
			}
		} finally {
			fs.rmSync(work, { recursive: true, force: true });
		}
	}, 120_000);

});
