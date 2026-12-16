import { REPL_BAUDRATE, serialLinesFor, type SerialLineState, type SerialLink } from "@henglosio/machine";

// How long closing may take — a port whose board went away may never settle.
const CLOSE_TIMEOUT_MS = 2000;

/** Whether this browser can reach a board by itself (Web Serial: Chromium, over HTTPS or localhost). */
export const webSerialSupported = (): boolean =>
	typeof navigator !== "undefined" && "serial" in navigator && typeof window !== "undefined" && window.isSecureContext;

/** Whether it can write a UF2 drive (File System Access: Chromium). */
export const driveAccessSupported = (): boolean =>
	typeof window !== "undefined" && "showDirectoryPicker" in window;

/** The DTR/RTS a board on `port` wants once open — see @henglosio/machine's serialLinesFor. */
export const linesOf = (port: SerialPort): SerialLineState => serialLinesFor(port.getInfo().usbVendorId);

/** A port as the user knows it: its USB ids, when it has them. */
export function describePort(port: SerialPort): string {
	const { usbVendorId, usbProductId } = port.getInfo();
	if (usbVendorId === undefined) return "the serial port";
	const hex = (id: number | undefined) => (id ?? 0).toString(16).padStart(4, "0");
	return `USB ${hex(usbVendorId)}:${hex(usbProductId)}`;
}

/**
 * A SerialLink over a Web Serial port: what @henglosio/machine's ReplSession
 * talks to the board's REPL through, in the browser.
 */
export class WebSerialLink implements SerialLink {

	private readonly listeners = new Set<(data: Uint8Array) => void>();
	private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
	private reading: Promise<void> | null = null;

	private constructor(readonly port: SerialPort) {}

	/** `port` opened at `baudRate`, its bytes flowing to onData. */
	static async open(port: SerialPort, baudRate = REPL_BAUDRATE): Promise<WebSerialLink> {
		const link = new WebSerialLink(port);
		await link.start(baudRate);
		return link;
	}

	private async start(baudRate: number): Promise<void> {
		await this.port.open({ baudRate });
		const readable = this.port.readable;
		if (!readable) throw new Error("The port opened, but can't be read.");
		const reader = readable.getReader();
		this.reader = reader;
		this.reading = (async () => {
			try {
				for (;;) {
					const { value, done } = await reader.read();
					if (done) break;
					if (value) for (const listener of this.listeners) listener(value);
				}
			} catch {
				// The board went away, or the reader was cancelled: the reading ends.
			} finally {
				reader.releaseLock();
			}
		})();
	}

	private async stop(): Promise<void> {
		await this.reader?.cancel().catch(() => {});
		await this.reading;
		this.reader = null;
		this.reading = null;
		await this.port.close().catch(() => {});
	}

	async write(data: Uint8Array): Promise<void> {
		const writable = this.port.writable;
		if (!writable) throw new Error("The port is closed.");
		const writer = writable.getWriter();
		try {
			await writer.write(data);
		} finally {
			writer.releaseLock();
		}
	}

	onData(listener: (data: Uint8Array) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async setSignals(signals: { dtr?: boolean; rts?: boolean }): Promise<void> {
		const set: SerialOutputSignals = {};
		if (signals.dtr !== undefined) set.dataTerminalReady = signals.dtr;
		if (signals.rts !== undefined) set.requestToSend = signals.rts;
		await this.port.setSignals(set);
	}

	// Web Serial has no "change the speed": the port is closed and opened again.
	async setBaudrate(baudrate: number): Promise<void> {
		await this.stop();
		await this.start(baudrate);
	}

	async close(): Promise<void> {
		await Promise.race([
			this.stop().catch(() => {}),
			new Promise<void>(resolve => setTimeout(resolve, CLOSE_TIMEOUT_MS)),
		]);
	}
}

/**
 * A 1200 baud touch: opening the port at 1200 and closing it reboots a board
 * with a UF2 bootloader (RP2, SAMD, nRF52 under MicroPython/TinyUSB) into it.
 */
export async function touch1200(port: SerialPort): Promise<void> {
	await port.open({ baudRate: 1200 });
	await port.setSignals({ dataTerminalReady: false }).catch(() => {});
	await port.close().catch(() => {});
}

/**
 * The board's port once it comes back (after a firmware write, the board
 * restarts with a new USB device): one this page may already use, with
 * `vendorId` when given. Null when none shows up in `timeoutMs` — a port the
 * page never had needs the user to pick it.
 */
export async function waitForPort(vendorId: number | undefined, timeoutMs: number, signal?: AbortSignal): Promise<SerialPort | null> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		signal?.throwIfAborted();
		const ports = await navigator.serial.getPorts();
		const found = ports.find(port => vendorId === undefined || port.getInfo().usbVendorId === vendorId);
		// getPorts lists a granted port while it's unplugged too: only one that opens is back.
		if (found && await opens(found)) return found;
		await new Promise(resolve => setTimeout(resolve, 500));
	}
	return null;
}

async function opens(port: SerialPort): Promise<boolean> {
	try {
		await port.open({ baudRate: REPL_BAUDRATE });
		await port.close();
		return true;
	} catch {
		return false;
	}
}
