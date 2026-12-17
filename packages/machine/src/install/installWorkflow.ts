import { BUILD_INFO, FIRMWARE_INFO, type FirmwareInfo } from "../protocol.js";
import { ReplError, type ReplSession } from "../repl/ReplSession.js";

/**
 * The runtime's folders on the board's filesystem — the runtime and the sdk
 * components import. Cleared before writing: a stale copy (an older
 * platform's, or one a frozen firmware now replaces) comes first on sys.path.
 */
export const RUNTIME_DIRS = ["/hio", "/henglosio"];

/** A compiled workflow's files: what a build left (Machine.build's output). */
export interface BuildFiles {
	/** Every file, "/"-separated, relative. */
	list(): Promise<string[]>;
	read(path: string): Promise<Uint8Array>;
}

/** What an install reports to. */
export type InstallContext = {
	info(line: string): void;
	progress(phase: string, pct?: number): void;
};

/** What an install needs of where it runs — the driver's ports and machines, or a browser's. */
export interface InstallHost {
	/** The board's REPL on `port`. */
	openRepl(port: string, timeoutMs?: number): Promise<ReplSession>;
	/**
	 * `port` didn't open at all — not a REPL that didn't answer. Null when the
	 * board can be written anyway (a UF2 drive is there: it's in its
	 * bootloader); the error to stop with otherwise.
	 */
	portFailed(port: string, err: unknown): Promise<Error | null>;
	/**
	 * Has the board's build machine write its firmware — its stock one, or the
	 * one build `firmware.buildId` made, erasing first unless `erase` is false.
	 * Resolves to the port the board's REPL is on now.
	 */
	flashFirmware(firmware: { buildId: string; erase: boolean } | null): Promise<string>;
}

export type InstallTarget = {
	/** The board's REPL — null for a board in its bootloader, with no serial port. */
	port: string | null;
	/** Where the board is when it has no port: its UF2 drive's name, "its drive"… */
	bootloader: string;
	/**
	 * The board written from scratch, whatever it runs: its firmware written
	 * and its filesystem left empty — components, files and all — before the
	 * build goes on it.
	 */
	fresh?: boolean;
};

/**
 * Installs a compiled workflow on the board. Two kinds of build:
 *
 * The runtime frozen into the board's firmware (FIRMWARE_INFO — a board whose
 * manifest has firmware.build):
 *   1. the board's frozen build (hio_build.BUILD_ID) is checked: only another
 *      one gets the firmware written — and the flash erased first only when the
 *      board runs no MicroPython or another version: over the same one, the
 *      filesystem (components, files, the stored program) stays;
 *   2. a runtime left on the filesystem by an older platform is removed — it
 *      would shadow the frozen one — and main.py/boot.py are uploaded;
 *   3. a soft reset starts main.py.
 *
 * The runtime as .mpy files:
 *   1. the board must run a MicroPython that imports this build's .mpy files —
 *      if it doesn't (fresh board, other version), the board's build machine
 *      writes its firmware first;
 *   2. the build (the runtime + main.py/boot.py) is uploaded over the REPL,
 *      replacing the runtime that was there — the components are installed by
 *      each session, not here;
 *   3. a soft reset starts main.py.
 *
 * `target.fresh`: the firmware is written either way, the flash erased, and
 * the filesystem checked empty after (a UF2 copy doesn't erase it).
 */
export async function installWorkflow(build: BuildFiles, target: InstallTarget, host: InstallHost, ctx: InstallContext): Promise<void> {
	// BUILD_INFO is for the driver (MpyCompiler), not the board.
	const files = (await build.list()).filter(file => file !== BUILD_INFO);
	const firmware = files.includes(FIRMWARE_INFO)
		? JSON.parse(new TextDecoder().decode(await build.read(FIRMWARE_INFO))) as FirmwareInfo
		: null;

	if (firmware) return installFrozen(build, files, firmware, target, host, ctx);

	const startMs = Date.now();
	let port = target.port;
	const wanted = await buildMpyVersion(build, files);

	// ── 1. MicroPython ───────────────────────────────────────────────────
	ctx.progress("check");

	// Only a board that *answers* without a REPL gets its firmware rewritten.
	// A port that doesn't even open is a connection problem (in use, adapter
	// stuck, unplugged) — erasing the flash over it would wipe a board that was fine.
	let repl: ReplSession | null = null;
	let running: [number, number] | null = null;
	if (target.fresh) {
		ctx.info("Erasing the board and writing MicroPython...");
	} else if (port) {
		try {
			repl = await host.openRepl(port);
			running = await repl.mpyVersion();
		} catch (err) {
			await noRepl(port, err, host, ctx);
		}
	} else {
		inBootloader(target, ctx);
	}

	if (target.fresh || !running || running[0] !== wanted) {
		if (!target.fresh) ctx.info(running
			? `The board imports mpy v${running[0]}, this build is v${wanted} — flashing MicroPython...`
			: "No MicroPython on the board — flashing it...");
		await repl?.close(false);
		port = await host.flashFirmware(null);
		repl = await host.openRepl(port, 15000);
		// Another MicroPython's files don't carry over — and a UF2 copy leaves them.
		await clearFiles(repl, ctx);
	}

	// ── 2. Upload ────────────────────────────────────────────────────────
	let restart = false;
	try {
		ctx.progress("upload", 0);
		// The runtime only: /components and /files are what sessions installed —
		// kept, so the next Play has nothing to resend.
		for (const dir of RUNTIME_DIRS) await repl!.remove(dir);
		await upload(repl!, build, files, ctx);
		restart = true;
	} finally {
		// ── 3. Start ─────────────────────────────────────────────────────
		await repl!.close(restart);
	}

	ctx.info(`Installed ${files.length} file(s) on ${port ?? "the board"} in ${Date.now() - startMs}ms.`);
}

// The runtime is in the firmware: write it when the board has another build,
// then leave only main.py/boot.py on the filesystem next to the components.
async function installFrozen(
	build: BuildFiles,
	files: string[],
	firmware: FirmwareInfo,
	target: InstallTarget,
	host: InstallHost,
	ctx: InstallContext,
): Promise<void> {
	const startMs = Date.now();
	let port = target.port;

	// ── 1. Firmware ───────────────────────────────────────────────────────
	ctx.progress("check");

	// What the board runs: its MicroPython and the build frozen into it ("" for
	// none — the official image, or an older platform's). A port that doesn't
	// open at all is a connection problem, not a board to rewrite.
	let repl: ReplSession | null = null;
	let running: { micropython: string; buildId: string } | null = null;
	if (target.fresh) ctx.info(`Erasing the board and writing MicroPython ${firmware.micropython} with the runtime...`);
	else if (!port) inBootloader(target, ctx);
	else try {
		repl = await host.openRepl(port);
		const out = await repl.exec([
			"import os",
			"try:",
			"    import hio_build",
			"    _b = hio_build.BUILD_ID",
			"except ImportError:",
			"    _b = ''",
			"print(os.uname().release, _b)",
		].join("\n"));
		const [micropython = "", buildId = ""] = (out.trim().split("\n").at(-1) ?? "").split(" ");
		running = { micropython, buildId };
	} catch (err) {
		await noRepl(port, err, host, ctx);
	}

	if (target.fresh) {
		port = await host.flashFirmware({ buildId: firmware.buildId, erase: true });
		repl = await host.openRepl(port, 15000);
		await clearFiles(repl, ctx);
	} else if (running?.buildId === firmware.buildId) {
		ctx.info(`The board already runs this runtime (build ${firmware.buildId}).`);
	} else {
		// Another MicroPython (or none): its filesystem and .mpy files don't carry
		// over — erased. The same one: only the firmware changes.
		const erase = running?.micropython !== firmware.micropython;
		ctx.info(!running
			? `No MicroPython on the board — flashing MicroPython ${firmware.micropython} with the runtime...`
			: erase
				? `The board runs MicroPython ${running.micropython}, this build is ${firmware.micropython} — erasing and flashing...`
				: `Flashing the runtime (build ${firmware.buildId}) — the board's files stay...`);
		await repl?.close(false);
		repl = null;
		port = await host.flashFirmware({ buildId: firmware.buildId, erase });
		repl = await host.openRepl(port, 15000);
		// An erase that can't reach the filesystem (a UF2 copy) leaves it to this.
		if (erase) await clearFiles(repl, ctx);
	}

	// ── 2. Upload ─────────────────────────────────────────────────────────
	let restart = false;
	try {
		ctx.progress("upload", 0);
		// A runtime on the filesystem (an older platform's) comes first on
		// sys.path — it would run instead of the frozen one.
		for (const dir of RUNTIME_DIRS) await repl!.remove(dir);
		await upload(repl!, build, files.filter(file => file !== FIRMWARE_INFO && file !== firmware.image), ctx);
		restart = true;
	} finally {
		// ── 3. Start ──────────────────────────────────────────────────────
		await repl!.close(restart);
	}

	ctx.info(`Installed the runtime (build ${firmware.buildId}) on ${port ?? "the board"} in ${Date.now() - startMs}ms.`);
}

// Writes `files` to the board — their folders first (components/ for
// components/__init__.py): a freshly erased board has none, and writing into
// one that doesn't exist fails with ENOENT.
async function upload(repl: ReplSession, build: BuildFiles, files: string[], ctx: InstallContext): Promise<void> {
	const folders = [...new Set(files.flatMap(file => parentFolders(file)))].sort((a, b) => a.length - b.length);
	await repl.mkdirs(folders.map(folder => `/${folder}`));
	for (let i = 0; i < files.length; i++) {
		const file = files[i]!;
		await repl.writeFile(`/${file}`, await build.read(file));
		ctx.progress("upload", Math.round(((i + 1) / files.length) * 100));
	}
}

// No REPL answered on the port. A board that opened but didn't answer gets its
// firmware written; a port that doesn't open at all is the host's to judge.
async function noRepl(port: string, err: unknown, host: InstallHost, ctx: InstallContext): Promise<void> {
	if (err instanceof ReplError) {
		ctx.info(`No answer from a REPL on ${port}: ${err.message}`);
		return;
	}
	const stop = await host.portFailed(port, err);
	if (stop) throw stop;
}

// What an erase should have left: an empty filesystem.
async function clearFiles(repl: ReplSession, ctx: InstallContext): Promise<void> {
	const removed = await repl.clearFiles();
	if (removed > 0) ctx.info(`Cleared the ${removed} file(s) left on the board's filesystem.`);
}

// A target without a port: what the board runs can't be asked — it's in its
// bootloader, so its firmware is written.
function inBootloader(target: InstallTarget, ctx: InstallContext): void {
	ctx.info(`No serial port — the board is in its bootloader (${target.bootloader}): writing its firmware.`);
}

// "a/b/c.mpy" -> ["a", "a/b"]
function parentFolders(file: string): string[] {
	const parts = file.split("/").slice(0, -1);
	return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

// The .mpy version the build was compiled for, from a .mpy header ('M',
// version, ...). Bytecode only needs this to match the board's — the
// sub-version is about native code, which this build has none of.
async function buildMpyVersion(build: BuildFiles, files: string[]): Promise<number> {
	const mpy = files.find(file => file.endsWith(".mpy"));
	if (!mpy) throw new Error("The build has no .mpy files — compile the workflow again.");
	const header = (await build.read(mpy)).subarray(0, 2);
	if (header[0] !== 0x4d) throw new Error(`Not a .mpy file: ${mpy}`);
	return header[1]!;
}
