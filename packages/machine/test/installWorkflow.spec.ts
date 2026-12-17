import { describe, expect, test } from "vitest";

import { BUILD_INFO, FIRMWARE_INFO, ReplError, installWorkflow, type BuildFiles, type InstallHost, type ReplSession } from "../src/index.js";

const text = (value: string) => new TextEncoder().encode(value);

// A board's REPL: what it runs, and what was done to it.
class FakeRepl {
	calls: string[] = [];
	constructor(private readonly board: { mpy?: number | null; release?: string; buildId?: string }) {}
	async mpyVersion(): Promise<[number, number] | null> {
		return this.board.mpy == null ? null : [this.board.mpy, 0];
	}
	async exec(code: string): Promise<string> {
		if (code.includes("hio_build")) return `${this.board.release ?? "1.29.0"} ${this.board.buildId ?? ""}\n`;
		return "";
	}
	async remove(path: string) { this.calls.push(`rm ${path}`); }
	async clearFiles() { this.calls.push("clear"); return 0; }
	async mkdirs(paths: string[]) { this.calls.push(`mkdir ${paths.join(",")}`); }
	async writeFile(path: string, data: Uint8Array) { this.calls.push(`write ${path} ${data.length}`); }
	async close(restart: boolean) { this.calls.push(`close ${restart}`); }
}

function buildOf(files: Record<string, Uint8Array>): BuildFiles {
	return { list: async () => Object.keys(files), read: async (path) => files[path]! };
}

function hostFor(repls: FakeRepl[], options: { portFailed?: InstallHost["portFailed"]; openFails?: unknown } = {}) {
	const opened: string[] = [];
	const flashed: Array<{ buildId: string; erase: boolean } | null> = [];
	let first = true;
	const host: InstallHost = {
		openRepl: async (port, timeoutMs) => {
			opened.push(`${port}${timeoutMs ? ` ${timeoutMs}` : ""}`);
			if (first && options.openFails) { first = false; throw options.openFails; }
			first = false;
			return repls.shift() as unknown as ReplSession;
		},
		portFailed: options.portFailed ?? (async () => new Error("port is gone")),
		flashFirmware: async (firmware) => { flashed.push(firmware); return "COM9"; },
	};
	return { host, opened, flashed };
}

const ctx = () => {
	const info: string[] = [];
	return { info, ctx: { info: (line: string) => info.push(line), progress: () => {} } };
};

const mpyBuild = () => buildOf({
	[BUILD_INFO]: text("{}"),
	"hio/__init__.mpy": new Uint8Array([0x4d, 6, 1, 2]),
	"hio/core/loop.mpy": new Uint8Array([0x4d, 6, 3]),
	"main.py": text("import hio\n"),
});

describe("installWorkflow — the runtime as .mpy", () => {

	test("a board that imports the build's .mpy: the runtime replaced, folders first, then a soft reset", async () => {
		const repl = new FakeRepl({ mpy: 6 });
		const { host, flashed } = hostFor([repl]);
		await installWorkflow(mpyBuild(), { port: "COM3", bootloader: "its drive" }, host, ctx().ctx);

		expect(flashed).toEqual([]);
		expect(repl.calls).toEqual([
			"rm /hio", "rm /henglosio",
			"mkdir /hio,/hio/core",
			"write /hio/__init__.mpy 4", "write /hio/core/loop.mpy 3", "write /main.py 11",
			"close true",
		]);
	});

	test("another .mpy version: MicroPython flashed first, the upload on the port it comes back on", async () => {
		const before = new FakeRepl({ mpy: 5 });
		const after = new FakeRepl({ mpy: 6 });
		const { host, opened, flashed } = hostFor([before, after]);
		await installWorkflow(mpyBuild(), { port: "COM3", bootloader: "its drive" }, host, ctx().ctx);

		expect(flashed).toEqual([null]);
		expect(before.calls).toEqual(["close false"]);
		expect(opened).toEqual(["COM3", "COM9 15000"]);
		// The new MicroPython's filesystem empty first — a UF2 copy leaves the old one's.
		expect(after.calls[0]).toBe("clear");
		expect(after.calls.at(-1)).toBe("close true");
	});

	test("fresh: written from scratch even over the right MicroPython — never asked what it runs", async () => {
		const after = new FakeRepl({ mpy: 6 });
		const { host, opened, flashed } = hostFor([after]);
		await installWorkflow(mpyBuild(), { port: "COM3", bootloader: "its drive", fresh: true }, host, ctx().ctx);

		expect(opened).toEqual(["COM9 15000"]);
		expect(flashed).toEqual([null]);
		expect(after.calls.slice(0, 3)).toEqual(["clear", "rm /hio", "rm /henglosio"]);
		expect(after.calls.at(-1)).toBe("close true");
	});

	test("a REPL that doesn't answer: the board gets MicroPython", async () => {
		const after = new FakeRepl({ mpy: 6 });
		const { host, flashed } = hostFor([after], { openFails: new ReplError("no answer") });
		await installWorkflow(mpyBuild(), { port: "COM3", bootloader: "its drive" }, host, ctx().ctx);
		expect(flashed).toEqual([null]);
	});

	test("a port that doesn't open stops — unless the host says the board can be written anyway", async () => {
		const stopped = hostFor([], { openFails: new Error("access denied") });
		await expect(installWorkflow(mpyBuild(), { port: "COM3", bootloader: "x" }, stopped.host, ctx().ctx)).rejects.toThrow("port is gone");
		expect(stopped.flashed).toEqual([]);

		const written = hostFor([new FakeRepl({ mpy: 6 })], { openFails: new Error("access denied"), portFailed: async () => null });
		await installWorkflow(mpyBuild(), { port: "COM3", bootloader: "x" }, written.host, ctx().ctx);
		expect(written.flashed).toEqual([null]);
	});

	test("no port: a board in its bootloader is written", async () => {
		const { host, flashed } = hostFor([new FakeRepl({ mpy: 6 })]);
		const { info, ctx: context } = ctx();
		await installWorkflow(mpyBuild(), { port: null, bootloader: "RPI-RP2" }, host, context);
		expect(flashed).toEqual([null]);
		expect(info[0]).toContain("RPI-RP2");
	});

});

describe("installWorkflow — the runtime frozen in the firmware", () => {

	const frozenBuild = () => buildOf({
		[BUILD_INFO]: text("{}"),
		[FIRMWARE_INFO]: text(JSON.stringify({ buildId: "b2", micropython: "1.29.0", image: "firmware.bin" })),
		"firmware.bin": new Uint8Array(100),
		"main.py": text("import hio\n"),
	});

	test("the same build on the board: no firmware, only main.py", async () => {
		const repl = new FakeRepl({ release: "1.29.0", buildId: "b2" });
		const { host, flashed } = hostFor([repl]);
		await installWorkflow(frozenBuild(), { port: "COM3", bootloader: "x" }, host, ctx().ctx);
		expect(flashed).toEqual([]);
		expect(repl.calls).toEqual(["rm /hio", "rm /henglosio", "mkdir ", "write /main.py 11", "close true"]);
	});

	test("another build over the same MicroPython: flashed without erasing", async () => {
		const { host, flashed } = hostFor([new FakeRepl({ release: "1.29.0", buildId: "b1" }), new FakeRepl({})]);
		await installWorkflow(frozenBuild(), { port: "COM3", bootloader: "x" }, host, ctx().ctx);
		expect(flashed).toEqual([{ buildId: "b2", erase: false }]);
	});

	test("another MicroPython: erased and flashed, its filesystem checked empty", async () => {
		const after = new FakeRepl({});
		const { host, flashed } = hostFor([new FakeRepl({ release: "1.22.0", buildId: "" }), after]);
		await installWorkflow(frozenBuild(), { port: "COM3", bootloader: "x" }, host, ctx().ctx);
		expect(flashed).toEqual([{ buildId: "b2", erase: true }]);
		expect(after.calls[0]).toBe("clear");
	});

	test("fresh: the same build on the board is written again, erased", async () => {
		const after = new FakeRepl({});
		const { host, flashed } = hostFor([after]);
		await installWorkflow(frozenBuild(), { port: "COM3", bootloader: "x", fresh: true }, host, ctx().ctx);
		expect(flashed).toEqual([{ buildId: "b2", erase: true }]);
		expect(after.calls[0]).toBe("clear");
	});

});
