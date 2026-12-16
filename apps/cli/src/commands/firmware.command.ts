import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, type WriteStream } from "node:fs";
import * as fs from "node:fs/promises";
import net from "node:net";
import * as path from "node:path";
import { exit } from "node:process";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import { PackageService, type BoardPackage, type PlatformPackage } from "@henglosio/shared";
import { resolveBoardOptions } from "@henglosio/workflow";
import {
	FIRMWARE_INFO,
	lineChannel,
	FIRMWARE_PATH,
	FsBuildOutput,
	MACHINE_PATHS,
	Machine,
	type FirmwareInfo,
	type FlashMethodName,
	type MachinePaths,
	type StepBroker,
	type StepChannel,
	type StepContext,
	type StepJob,
} from "@henglosio/driver/machine";
import { resolvePlatform } from "../core/platform.js";

// Where the container sees what's mounted — the driver's layout.
const PATHS: MachinePaths = MACHINE_PATHS;

// The driver's build cache for the same image: what one prepares, the other reuses.
const cacheVolume = (image: string) => `henglosio-build-cache-${createHash("sha256").update(image).digest("hex").slice(0, 16)}`;

type Options = { output: string; method?: string; port?: string; volume?: string; firmware?: string; baudrate: string; erase?: boolean; force?: boolean };

/**
 * Registers `hio firmware prepare|build|flash [board]`: runs a board's firmware
 * script in its image, the way the driver does — the same steps, over the same
 * stdin/stdout — to try it without the studio. `prepare` runs only the board's
 * prepare — again, with --force, even when it already succeeded — so the cache
 * is ready before a first build.
 *
 * The platform the board depends on is fetched here (HIO_REGISTRY_URL); the
 * board, the platform and this `hio`'s hio-firmware are mounted in a
 * container of the board's image (`docker run`), removed once the step ends.
 *
 * @param cli The `hio` program to add the command to.
 */
export const registerFirmwareCommand = (cli: Command) => {
	const firmwareCommand = cli.command("firmware <action> [board]");
	firmwareCommand.description("try a board's firmware script in its image — action: prepare, build or flash");
	firmwareCommand.option("--output <path>", "build: where the build goes", "hio-build");
	firmwareCommand.option("--method <method>", "flash: serial or uf2 (default: the board's first)");
	firmwareCommand.option("--port <url>", "flash by serial: an RFC 2217 server on the board's port (rfc2217://host:port)");
	firmwareCommand.option("--volume <path>", "flash by uf2: the board's drive, mounted (e.g. E:\\ or /media/RPI-RP2)");
	firmwareCommand.option("--firmware <build>", "flash: the build whose firmware to write (its build id) — default: the board's stock firmware");
	firmwareCommand.option("--baudrate <rate>", "flash: baud rate", "460800");
	firmwareCommand.option("--erase", "flash: erase the flash first");
	firmwareCommand.option("--force", "prepare: run it again, even when it already succeeded");
	firmwareCommand.action(async (action: string, boardArg: string | undefined, options: Options) => {
		try {
			await run(action, path.resolve(process.cwd(), boardArg ?? "."), options);
		} catch (err) {
			console.error(`[-] ${err instanceof Error ? err.message : String(err)}`);
			exit(1);
		}
	});
};

async function run(action: string, boardDir: string, options: Options): Promise<void> {
	if (action !== "prepare" && action !== "build" && action !== "flash") {
		throw new Error(`Unknown action: ${action} — use prepare, build or flash.`);
	}

	const board = await new PackageService().validateBoard(boardDir);
	if (!board) throw new Error(`Invalid board package at ${boardDir} — run hio lint for why.`);
	const platform = await resolvePlatform(board.dependences.platform);
	const machine = new DockerRunMachine(board, platform, await firmwareRoot());
	const job = jobFor(board, platform);

	const ctx: StepContext = {
		signal: new AbortController().signal,
		log: (_stream, line) => { process.stdout.write(line); },
		progress: (phase) => { console.log(`[${phase}]`); },
	};

	if (action === "prepare") {
		const { mpyCross } = await machine.prepare(job, ctx, { force: options.force ?? false });
		console.log(`[+] Ready — mpy-cross: ${mpyCross}`);
		return;
	}

	if (action === "build") {
		const output = path.resolve(process.cwd(), options.output);
		const result = await machine.build(job, new FsBuildOutput(output), ctx);
		console.log(result.frozen
			? `[+] Firmware built (build ${result.buildId}) in ${output} — flash it with --firmware ${result.buildId}`
			: `[+] Runtime built (${result.modules} modules) in ${output}`);
		return;
	}

	const method = (options.method ?? board.firmware.methods[0]) as FlashMethodName;
	if (method !== "serial" && method !== "uf2") throw new Error(`Unknown flash method ${method} — use serial or uf2.`);
	if (method === "serial" && !options.port) throw new Error("--port is required to flash by serial (rfc2217://host:port).");
	if (method === "uf2" && !options.volume) throw new Error("--volume is required to flash by uf2 (the board's drive).");

	const broker = new LocalBroker(method, options);
	try {
		await machine.flash(job, {
			method,
			baudrate: Number(options.baudrate),
			erase: options.erase ?? false,
			firmware: options.firmware ?? await builtFirmware(options.output),
		}, broker, ctx);
	} finally {
		broker.destroy();
	}
	console.log("[+] Written.");
}

// What the steps work on, with the board's default options.
function jobFor(board: BoardPackage, platform: PlatformPackage): StepJob {
	return {
		board: {
			name: board.name,
			script: board.firmware.script,
			micropython: board.firmware.micropython,
			image: board.firmware.image,
			options: (board.options ?? []).map(option => ({ key: option.key, ...(option.scope ? { scope: option.scope } : {}) })),
		},
		platform: { version: platform.version, packages: platform.runtime.packages, files: platform.runtime.files },
		options: resolveBoardOptions(board.options ?? [], {}),
	};
}

// The build id of the firmware in a build folder, when there's one.
async function builtFirmware(output: string): Promise<string | null> {
	const info = await fs.readFile(path.join(path.resolve(process.cwd(), output), FIRMWARE_INFO), "utf-8")
		.then(text => JSON.parse(text) as FirmwareInfo, () => null);
	return info?.buildId ?? null;
}

// This `hio`'s hio-firmware: dist/hio-firmware next to this code once built,
// or the monorepo's packages/hio-firmware/src.
async function firmwareRoot(): Promise<string> {
	const here = path.dirname(fileURLToPath(import.meta.url));
	const candidates = [process.env["HIO_FIRMWARE_SRC"], path.join(here, "hio-firmware")];
	for (let dir = here; path.dirname(dir) !== dir; dir = path.dirname(dir)) candidates.push(path.join(dir, "packages", "hio-firmware", "src"));
	for (const candidate of candidates) {
		if (candidate && await fs.access(path.join(candidate, "henglosio", "firmware", "__init__.py")).then(() => true, () => false)) return candidate;
	}
	throw new Error("hio-firmware isn't with this hio — build the CLI first (pnpm build), or set HIO_FIRMWARE_SRC.");
}

/** A board's image, run once per step with `docker run -i --rm`: stdin and stdout are the step's channel. */
class DockerRunMachine extends Machine {

	readonly paths = PATHS;

	constructor(private readonly board: BoardPackage, private readonly platform: PlatformPackage, private readonly firmware: string) {
		super();
	}

	protected async open(): Promise<StepChannel> {
		const docker = spawn("docker", [
			"run", "-i", "--rm",
			"--volume", `${this.board.path}:${PATHS.board}:ro`,
			"--volume", `${this.platform.path}:${PATHS.platform}:ro`,
			"--volume", `${this.firmware}:${FIRMWARE_PATH}:ro`,
			"--volume", `${cacheVolume(this.board.firmware.image)}:${PATHS.cache}`,
			"--env", `PYTHONPATH=${FIRMWARE_PATH}`,
			"--env", "PYTHONUNBUFFERED=1",
			"--env", "PYTHONDONTWRITEBYTECODE=1",
			"--workdir", "/workspace",
			this.board.firmware.image,
			"python3", "-m", "henglosio.firmware",
		], { stdio: ["pipe", "pipe", "inherit"] });

		const exit = new Promise<number>((resolve) => {
			docker.on("error", (err) => { console.error(`[-] Couldn't run docker: ${err.message}`); resolve(-1); });
			docker.on("close", (code) => resolve(code ?? -1));
		});
		return lineChannel(docker.stdin, docker.stdout, exit);
	}

}

/**
 * What the board's script writes through, here: an RFC 2217 server the user
 * runs on the board's port (--port), or the board's drive (--volume).
 */
class LocalBroker implements StepBroker {

	private readonly sockets = new Map<number, net.Socket>();
	private readonly files = new Map<number, WriteStream>();

	constructor(private readonly method: FlashMethodName, private readonly options: Options) {}

	async request(id: number, method: string, options: Record<string, unknown>, toMachine: (data: Uint8Array) => void): Promise<Record<string, unknown>> {
		if (method !== this.method) throw Object.assign(new Error(`This flash writes the board by ${this.method}, not ${method}.`), { id: "method_unsupported" });

		if (method === "serial") {
			const url = new URL(this.options.port!);
			const socket = net.connect(Number(url.port), url.hostname);
			await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); })
				.catch((err: Error) => { throw Object.assign(new Error(`Couldn't reach ${this.options.port}: ${err.message}`), { id: "device_unavailable" }); });
			socket.on("data", (data: Buffer) => toMachine(data));
			socket.on("error", () => {});
			this.sockets.set(id, socket);
			return { baudrate: typeof options["baudrate"] === "number" ? options["baudrate"] : Number(this.options.baudrate) };
		}

		const file = createWriteStream(path.join(this.options.volume!, "firmware.uf2"));
		this.files.set(id, file);
		return { volume: this.options.volume! };
	}

	bytes(id: number, data: Uint8Array): void {
		this.sockets.get(id)?.write(data);
		this.files.get(id)?.write(data);
	}

	async release(id: number): Promise<void> {
		this.sockets.get(id)?.end();
		this.sockets.delete(id);
		const file = this.files.get(id);
		this.files.delete(id);
		if (file) await new Promise<void>((resolve) => file.end(() => resolve()));
	}

	destroy(): void {
		for (const socket of this.sockets.values()) socket.destroy();
		for (const file of this.files.values()) file.destroy();
	}

}
