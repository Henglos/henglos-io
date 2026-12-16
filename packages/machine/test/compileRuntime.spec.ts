import { gzipSync } from "node:zlib";
import { describe, expect, test } from "vitest";

import {
	BUILD_INFO,
	MemoryBuild,
	RuntimeCompileError,
	compileRuntime,
	readPackage,
	readTar,
	runtimeModules,
	type ModuleCompiler,
	type RuntimeSource,
} from "../src/index.js";

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (data: Uint8Array) => new TextDecoder().decode(data);

// A ustar archive of `files` — what npm packs (a "5" entry for a folder, to be skipped).
function tar(files: Record<string, string>, folders: string[] = []): Uint8Array {
	const blocks: Buffer[] = [];
	const entry = (name: string, body: Buffer, type: string) => {
		const header = Buffer.alloc(512);
		// A long path goes in the prefix field, like npm does.
		const split = name.length > 100 ? name.lastIndexOf("/", name.length - 1) : -1;
		header.write(split > 0 ? name.slice(split + 1) : name, 0, 100, "utf-8");
		if (split > 0) header.write(name.slice(0, split), 345, 155, "utf-8");
		header.write("0000644\0", 100);
		header.write(body.length.toString(8).padStart(11, "0") + "\0", 124);
		header.write(type, 156);
		header.write("ustar\0" + "00", 257);
		blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
	};
	for (const folder of folders) entry(folder, Buffer.alloc(0), "5");
	for (const [name, content] of Object.entries(files)) entry(name, Buffer.from(content), "0");
	blocks.push(Buffer.alloc(1024));
	return new Uint8Array(Buffer.concat(blocks));
}

const source = (entries: Record<string, string>, packages = ["hio", "henglosio"], files = ["main.py", "boot.py"]): RuntimeSource => ({
	packages,
	files,
	entries: new Map(Object.entries(entries).map(([path, text]) => [path, encode(text)])),
});

// A compiler that "compiles" to M + the source, and fails a module with SYNTAX in it.
const fake: ModuleCompiler = async (name, text) =>
	text.includes("SYNTAX") ? { error: `${name}: SyntaxError` } : { mpy: encode(`M${name}:${text}`) };

describe("readTar", () => {

	test("reads the regular files, with long paths in the prefix, and skips folders", () => {
		const long = `package/${"a/".repeat(60)}deep.py`;
		const files = readTar(tar({ "package/manifest.yaml": "kind: platform", [long]: "x = 1" }, ["package/hio/"]));
		expect([...files.keys()]).toEqual(["package/manifest.yaml", long]);
		expect(decode(files.get(long)!)).toBe("x = 1");
	});

	test("readPackage un-gzips and takes package/ off", async () => {
		const files = await readPackage(new Uint8Array(gzipSync(tar({ "package/hio/core.py": "pass", "package/main.py": "import hio" }))));
		expect([...files.keys()]).toEqual(["hio/core.py", "main.py"]);
	});

});

describe("compileRuntime", () => {

	test("lays the build out like hio-firmware's .mpy build", async () => {
		const build = new MemoryBuild();
		const result = await compileRuntime(source({
			"hio/__init__.py": "",
			"hio/core.py": "a = 1",
			"hio/system/x.py": "b = 2",
			"hio/__pycache__/core.py": "stale",
			"hio/notes.txt": "not python",
			"henglosio/sdk/api.py": "c = 3",
			"main.py": "import hio",
			"boot.py": "",
			"test/test_core.py": "not the runtime",
		}), { micropython: "1.29.0", mpyCross: "mpy-cross-wasm@1.2.0/6.3" }, fake, build);

		expect(result).toEqual({ modules: 5, files: 2 });
		expect((await build.list()).sort()).toEqual([
			"boot.py",
			BUILD_INFO,
			"henglosio/__init__.mpy",
			"henglosio/sdk/api.mpy",
			"hio/__init__.mpy",
			"hio/core.mpy",
			"hio/system/x.mpy",
			"main.py",
		]);
		// Compiled under the name tracebacks show; henglosio got an __init__.py.
		expect(decode(await build.read("hio/system/x.mpy"))).toBe("Mhio/system/x.py:b = 2");
		expect(decode(await build.read("henglosio/__init__.mpy"))).toBe("Mhenglosio/__init__.py:");
		expect(decode(await build.read("main.py"))).toBe("import hio");
		expect(JSON.parse(decode(await build.read(BUILD_INFO)))).toEqual({ mpyCross: "mpy-cross-wasm@1.2.0/6.3", micropython: "1.29.0" });
	});

	test("a module that doesn't compile fails it all, and the last build stays", async () => {
		const build = new MemoryBuild();
		await build.write("hio/core.mpy", encode("old"), false);

		const failed = compileRuntime(source({ "hio/core.py": "SYNTAX", "hio/ok.py": "", "main.py": "", "boot.py": "" }, ["hio"]),
			{ micropython: "1.29.0", mpyCross: "x" }, fake, build);

		await expect(failed).rejects.toBeInstanceOf(RuntimeCompileError);
		await expect(failed).rejects.toThrow("hio/core.py: hio/core.py: SyntaxError");
		expect(decode(await build.read("hio/core.mpy"))).toBe("old");
	});

	test("a package or a file the platform doesn't have is an error", async () => {
		await expect(compileRuntime(source({ "hio/a.py": "" }, ["hio", "henglosio"], []), { micropython: "1", mpyCross: "x" }, fake, new MemoryBuild()))
			.rejects.toThrow("henglosio/");
		await expect(compileRuntime(source({ "hio/a.py": "" }, ["hio"], ["main.py"]), { micropython: "1", mpyCross: "x" }, fake, new MemoryBuild()))
			.rejects.toThrow("main.py");
	});

	test("modules come in pipeline.py's walk order", () => {
		const names = runtimeModules(source({ "hio/b.py": "", "hio/a/z.py": "", "hio/a.py": "", "hio/__init__.py": "" }, ["hio"])).map(m => m.name);
		expect(names).toEqual(["hio/__init__.py", "hio/a/z.py", "hio/a.py", "hio/b.py"]);
	});

});
