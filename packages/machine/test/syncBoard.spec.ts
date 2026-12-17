import { describe, expect, test } from "vitest";

import { sha256Hex, syncBoard, type InstallPlan, type PackageSources, type SyncBoardFiles } from "../src/index.js";

// A board with an empty filesystem that keeps what it's sent — and imports no .mpy: the components go as source.
class MemoryBoard implements SyncBoardFiles {
	files = new Map<string, Uint8Array>();
	async exec(code: string) { return code.includes("_walk") ? "<<{\"files\": [], \"dirs\": [], \"roots\": [], \"index\": {}, \"settings\": null}>>" : ""; }
	async writeFile(path: string, data: Uint8Array) { this.files.set(path, data); }
	async remove() {}
	async mkdirs() {}
	async mpyVersion(): Promise<[number, number] | null> { return null; }
}

const noCompiler = { compile: async () => { throw new Error("not called"); } };
const silent = { info: () => {}, progress: () => {} };

// A package's files, as a browser gets them from the hosting: path in the package -> source.
const sources = (files: Record<string, string>): PackageSources => ({ read: async (_component, file) => files[file] ?? null });

const plan = (script: string): InstallPlan => ({
	components: [{ name: "@acme/component-led", version: "1.0.0", module: "led", actions: [{ module: "blink", script }] }],
	files: [],
});

describe("syncBoard — the components' sources from anywhere", () => {

	test("an action and what it imports from its folder, by path in the package — ./ and .. resolved", async () => {
		const board = new MemoryBoard();
		await syncBoard(board, plan("./src/../src/blink.py"), sources({
			"src/blink.py": "from .pins import LED\n",
			"src/pins.py": "LED = 2\n",
		}), noCompiler, silent);

		expect([...board.files.keys()].filter(path => path.endsWith(".py")).sort()).toEqual([
			"/components/__init__.py", "/components/led/__init__.py", "/components/led/blink.py", "/components/led/pins.py",
		]);
	});

	test("a script the package doesn't have stops it, naming the package", async () => {
		await expect(syncBoard(new MemoryBoard(), plan("src/blink.py"), sources({}), noCompiler, silent))
			.rejects.toThrow("@acme/component-led@1.0.0: src/blink.py isn't in the package.");
	});

	test("a file whose bytes aren't its sha256 is refused", async () => {
		const data = new TextEncoder().encode("{}");
		const install: InstallPlan = { components: [], files: [{ path: "/secrets/c1.json", sha256: "0".repeat(64), data }] };
		await expect(syncBoard(new MemoryBoard(), install, sources({}), noCompiler, silent)).rejects.toThrow("doesn't match its sha256");

		const board = new MemoryBoard();
		await syncBoard(board, { components: [], files: [{ path: "/secrets/c1.json", sha256: await sha256Hex(data), data }] }, sources({}), noCompiler, silent);
		expect(board.files.get("/secrets/c1.json")).toEqual(data);
	});

});
