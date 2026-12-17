import { ESPLoader, Transport, type IEspLoaderTerminal } from "esptool-js";
import { ReplSession, installWorkflow, type InstallHost } from "@henglosio/machine";
import type { IBoardBrowser, IBoardBrowserFlash } from "@henglosio/workflow";
import { getBrowserFirmware } from "@/shared/api";
import type { BrowserBuild } from "./browserCompile";
import type { BrowserTaskContext } from "./browserTask";
import { WebSerialLink, describePort, linesOf, touch1200, waitForPort } from "./webSerial";

// esptool's speed when the board doesn't say (esptool's own default is 460800 too).
const ESPTOOL_BAUDRATE = 460800;
// How long a board gets to come back with a port after a UF2 write, before the user is asked for it.
const PORT_BACK_MS = 20_000;

/**
 * Something only the user can do — the browser lets a page pick a port or a
 * drive only from a click. The flash waits for it: the UI shows `label` as a
 * button and runs `act` on its click.
 */
export type UserStep = <T>(step: { label: string; hint: string; act: () => Promise<T> }) => Promise<T>;

export type BrowserFlashOptions = {
	workflowId: string;
	board: IBoardBrowser;
	build: BrowserBuild;
	/** The board's port — null for a board in its bootloader, with none (a UF2 drive). */
	port: SerialPort | null;
	ask: UserStep;
};

/**
 * Puts the workflow on the board from the browser: @henglosio/machine's
 * installWorkflow — the same as a driver's Flash — with Web Serial for the
 * REPL and the board manifest's `browser.flash` tool for its firmware, when it
 * has none or another MicroPython. Any board whose tool is one of these.
 */
export async function flashInBrowser(options: BrowserFlashOptions, ctx: BrowserTaskContext): Promise<void> {
	const { board, port } = options;
	const ports = new PortIds();

	const host: InstallHost = {
		openRepl: async (id, timeoutMs) => {
			const serial = ports.get(id);
			const link = await WebSerialLink.open(serial);
			return ReplSession.connect(link, { ...(timeoutMs !== undefined ? { timeoutMs } : {}), signals: linesOf(serial) });
		},
		portFailed: async (id, err) => new Error(
			`Couldn't open ${describePort(ports.get(id))}: ${err instanceof Error ? err.message : String(err)}. ` +
			"Is it open somewhere else — another tab, a serial monitor, a driver?",
		),
		flashFirmware: async () => {
			ctx.progress("flash", 0);
			ctx.info(`Downloading ${board.firmware.url.split("/").pop()}...`);
			const firmware = await getBrowserFirmware(options.workflowId);
			ctx.signal.throwIfAborted();
			const back = await writeFirmware(board.flash, firmware, port, options.ask, ctx);
			ctx.progress("flash", 100);
			return ports.id(back);
		},
	};

	await installWorkflow(
		options.build.build,
		// Every Flash from the browser starts the board over: erased, MicroPython
		// written, nothing left on its filesystem.
		{ port: port ? ports.id(port) : null, bootloader: board.flash.tool === "uf2" ? "its UF2 drive" : "its bootloader", fresh: true },
		host,
		{ info: ctx.info, progress: ctx.progress },
	);
}

/** Writes `firmware` with the board's tool. Resolves to the port the board's REPL is on now. */
async function writeFirmware(
	flash: IBoardBrowserFlash,
	firmware: Uint8Array,
	port: SerialPort | null,
	ask: UserStep,
	ctx: BrowserTaskContext,
): Promise<SerialPort> {
	switch (flash.tool) {
		case "esptool": return esptool(flash, firmware, port, ask, ctx);
		case "uf2": return uf2(firmware, port, ask, ctx);
	}
}

// Espressif's ROM bootloader, over the board's port: one connection, the whole
// flash erased and written in it, then a hard reset into the new firmware.
async function esptool(
	flash: Extract<IBoardBrowserFlash, { tool: "esptool" }>,
	firmware: Uint8Array,
	port: SerialPort | null,
	ask: UserStep,
	ctx: BrowserTaskContext,
): Promise<SerialPort> {
	const serial = port ?? await ask({
		label: "Choose the board's port",
		hint: "esptool writes it through its serial port.",
		act: () => navigator.serial.requestPort(),
	});

	let partial = "";
	const terminal: IEspLoaderTerminal = {
		clean: () => {},
		write: (data) => { partial += data; },
		writeLine: (data) => { ctx.log("stdout", partial + data); partial = ""; },
	};

	const transport = new Transport(serial, false);
	const loader = new ESPLoader({ transport, baudrate: flash.baudrate ?? ESPTOOL_BAUDRATE, romBaudrate: 115200, terminal });
	try {
		await loader.main();
		const found = loader.chip.CHIP_NAME;
		if (chipKey(found) !== chipKey(flash.chip)) {
			throw new Error(`The board is an ${found}, not the ${flash.chip} this board package is for.`);
		}
		ctx.signal.throwIfAborted();
		// The whole flash erased first. esptool-js's own eraseAll is skipped,
		// silently, when its stub didn't load — so it's done here, and said: the
		// ROM can't erase it all, and installWorkflow clears the files after.
		if (loader.IS_STUB) {
			ctx.info("Erasing the flash...");
			await loader.eraseFlash();
		} else {
			ctx.info("esptool's stub didn't start: the flash can't be erased as a whole — the board's files are cleared once MicroPython runs.");
		}
		ctx.signal.throwIfAborted();
		await loader.writeFlash({
			fileArray: [{ data: firmware, address: parseInt(flash.offset, 16) }],
			flashMode: "keep",
			flashFreq: "keep",
			flashSize: "keep",
			eraseAll: false,
			compress: true,
			reportProgress: (_file, written, total) => ctx.progress("flash", Math.round((written / total) * 100)),
		});
		await loader.after("hard_reset");
	} finally {
		await transport.disconnect().catch(() => {});
	}
	return serial;
}

// "ESP32-S3" and "esp32s3" are the same chip.
const chipKey = (chip: string) => chip.toLowerCase().replace(/[^a-z0-9]/g, "");

// The board's UF2 drive: rebooted into it (a 1200 baud touch) when it runs
// MicroPython, the file copied, and its port picked up once it's back.
async function uf2(firmware: Uint8Array, port: SerialPort | null, ask: UserStep, ctx: BrowserTaskContext): Promise<SerialPort> {
	const vendor = port?.getInfo().usbVendorId;
	if (port) {
		ctx.info("Restarting the board into its bootloader (a 1200 baud touch)...");
		await touch1200(port).catch(() => {});
	}

	const drive = await ask({
		label: "Choose the board's drive",
		hint: "In its bootloader the board shows up as a drive (RPI-RP2…). If it doesn't, hold its BOOTSEL button while plugging it in.",
		act: () => window.showDirectoryPicker({ id: "hio-uf2", mode: "readwrite" }),
	});
	ctx.signal.throwIfAborted();
	// Every UF2 bootloader has it — a guard against writing to another drive.
	if (!await drive.getFileHandle("INFO_UF2.TXT").then(() => true, () => false)) {
		throw new Error(`"${drive.name}" isn't a UF2 drive (it has no INFO_UF2.TXT).`);
	}

	ctx.info(`Writing the firmware to ${drive.name}...`);
	const file = await drive.getFileHandle("firmware.uf2", { create: true });
	const writable = await file.createWritable();
	await writable.write(firmware as Uint8Array<ArrayBuffer>);
	// The board restarts as soon as the last block lands — the drive may be gone before this returns.
	await writable.close().catch(() => {});
	ctx.info("Written — the board restarts into its new firmware.");

	const back = vendor !== undefined ? await waitForPort(vendor, PORT_BACK_MS, ctx.signal) : null;
	return back ?? ask({
		label: "Choose the board's port",
		hint: "It restarted with a new serial port — pick it, so the runtime can be sent.",
		act: () => navigator.serial.requestPort(),
	});
}

// The ports a flash goes through, by the ids installWorkflow passes around.
class PortIds {
	private readonly ports = new Map<string, SerialPort>();

	id(port: SerialPort): string {
		for (const [id, known] of this.ports) if (known === port) return id;
		const id = `webserial-${this.ports.size + 1}`;
		this.ports.set(id, port);
		return id;
	}

	get(id: string): SerialPort {
		const port = this.ports.get(id);
		if (!port) throw new Error(`No port ${id}.`);
		return port;
	}
}
