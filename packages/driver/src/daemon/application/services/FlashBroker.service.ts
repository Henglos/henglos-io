import { createWriteStream, type WriteStream } from "node:fs";
import path from "node:path";
import { finished } from "node:stream/promises";
import type { FlashTarget } from "@henglosio/shared";
import { injectable } from "tsyringe";
import type { StepBroker } from "@henglosio/machine";
import { REPL_BAUDRATE } from "./ReplSession.service.js";
import { UF2Drives } from "./UF2Drives.service.js";
import { USBTunnel, type SerialLink } from "./USBTunnel.service.js";
import { createLogger } from "../../infrastructure/logger/Logger.js";

const log = createLogger("broker");

// esptool's speed once connected, when neither the target nor the script names
// one — the port opens at the REPL's speed, esptool raises it over RFC 2217.
const DEFAULT_SERIAL_BAUDRATE = 460800;
// How long a UF2 drive gets to show up, and to go away once written.
const UF2_TIMEOUT_MS = 15_000;
const UF2_GONE_TIMEOUT_MS = 10_000;
const POLL_MS = 250;

/** A refusal the step is told about: `id` says what (method_unsupported, device_unavailable…). */
export class BrokerFailure extends Error {
	constructor(readonly id: string, message: string) {
		super(message);
		this.name = "BrokerFailure";
	}
}

type Connection =
	| { method: "serial"; link: SerialLink }
	| { method: "uf2"; volume: string; mount: string; file: WriteStream };

/**
 * Makes each flash's broker — what the board's script, in the build machine,
 * writes the firmware through (see Machine.flash).
 */
@injectable()
export class FlashBrokerService {

	constructor(
		private readonly usbTunnel: USBTunnel,
		private readonly drives: UF2Drives,
	) {}

	/** `target`: where and how the studio has the firmware written. */
	createSession(target: FlashTarget): FlashBrokerSession {
		return new FlashBrokerSession(target, this.usbTunnel, this.drives);
	}

}

/**
 * A flash's broker: it sets up the method the flash target names — and only
 * that one — and holds the connections. Everything goes over the step's
 * channel: the serial port's bytes (RFC 2217, served on the real port) and the
 * UF2 file. The flash ends with destroy(), which lets go of whatever the step
 * didn't release.
 */
export class FlashBrokerSession implements StepBroker {

	private readonly connections = new Map<number, Connection>();

	constructor(
		private readonly target: FlashTarget,
		private readonly usbTunnel: USBTunnel,
		private readonly drives: UF2Drives,
	) {}

	async request(id: number, method: string, options: Record<string, unknown>, toMachine: (data: Uint8Array) => void): Promise<Record<string, unknown>> {
		if (method !== this.target.method) {
			throw new BrokerFailure("method_unsupported", `This flash writes the board by ${this.target.method}, not ${method} — pick ${method} in the studio.`);
		}
		if (this.connections.has(id)) throw new BrokerFailure("bad_request", `Connection ${id} is already set up.`);

		if (method === "serial") {
			const target = this.target as Extract<FlashTarget, { method: "serial" }>;
			const link = await this.usbTunnel.attach(target.port, REPL_BAUDRATE, toMachine).catch((err: unknown) => {
				throw new BrokerFailure("device_unavailable", `Couldn't open ${target.port}: ${err instanceof Error ? err.message : String(err)}`);
			});
			this.connections.set(id, { method: "serial", link });
			const requested = typeof options["baudrate"] === "number" ? options["baudrate"] : undefined;
			return { baudrate: target.baudrate ?? requested ?? DEFAULT_SERIAL_BAUDRATE };
		}

		const timeoutMs = typeof options["timeoutMs"] === "number" ? options["timeoutMs"] : UF2_TIMEOUT_MS;
		const { volume, mount } = await this.findDrive(timeoutMs);
		const file = createWriteStream(path.join(mount, "firmware.uf2"));
		file.on("error", () => {});  // seen at release, from finished()
		log.info(`Writing ${path.join(mount, "firmware.uf2")}`);
		this.connections.set(id, { method: "uf2", volume, mount, file });
		return { volume: mount };
	}

	bytes(id: number, data: Uint8Array): void {
		const connection = this.connections.get(id);
		if (connection?.method === "serial") connection.link.write(data);
		else if (connection?.method === "uf2") connection.file.write(data);
	}

	async release(id: number): Promise<void> {
		const connection = this.connections.get(id);
		if (!connection) throw new BrokerFailure("not_found", `No connection ${id} — released, or never made.`);
		this.connections.delete(id);

		if (connection.method === "serial") {
			await connection.link.close();
			return;
		}

		// The whole file came: close it — the board restarts as soon as it has the
		// whole image, sometimes before the file is closed. Gone, it got it; still
		// there, it didn't.
		try {
			connection.file.end();
			await finished(connection.file);
		} catch (err) {
			if (await this.drives.find(connection.volume)) {
				throw new BrokerFailure("device_unavailable", `Couldn't write to ${connection.mount}: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		// Written: the board restarts out of its bootloader and the drive goes away.
		if (!(await this.waitFor(async () => !(await this.drives.find(connection.volume)), UF2_GONE_TIMEOUT_MS))) {
			log.warn(`${connection.mount} is still there after the write — the board may not have taken it.`);
		}
	}

	/** The flash ended: what the step didn't release goes. */
	async destroy(): Promise<void> {
		const open = [...this.connections.values()];
		this.connections.clear();
		for (const connection of open) {
			if (connection.method === "serial") await connection.link.close().catch(() => {});
			else connection.file.destroy();
		}
	}

	// The target's drive: there already, or once the board restarts in its
	// bootloader through the target's port — with none, once it shows up (the
	// board plugged in with BOOTSEL held).
	private async findDrive(timeoutMs: number): Promise<{ volume: string; mount: string }> {
		const { volume, port } = this.target as Extract<FlashTarget, { method: "uf2" }>;

		let mount = await this.drives.find(volume);
		if (!mount) {
			if (port) {
				log.info(`${volume} isn't there — restarting the board on ${port} in its bootloader`);
				try {
					await this.drives.enterBootloader(port);
				} catch (err) {
					throw new BrokerFailure("device_unavailable", `${volume} isn't there, and the board on ${port} couldn't be restarted in its bootloader: ${err instanceof Error ? err.message : String(err)}`);
				}
			} else {
				log.info(`${volume} isn't there — waiting for it`);
			}
			await this.waitFor(async () => (mount = await this.drives.find(volume)) !== null, timeoutMs);
		}
		if (!mount) {
			const hint = port ? "is the board in its bootloader?" : "hold BOOTSEL while plugging the board in, or pick its serial port";
			throw new BrokerFailure("device_unavailable", `${volume} didn't show up in ${Math.round(timeoutMs / 1000)}s — ${hint}.`);
		}
		return { volume, mount };
	}

	// Polls `done` until it's true (→ true) or `timeoutMs` passes (→ false).
	private async waitFor(done: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
		const until = Date.now() + timeoutMs;
		for (;;) {
			if (await done()) return true;
			if (Date.now() >= until) return false;
			await new Promise(resolve => setTimeout(resolve, POLL_MS));
		}
	}

}
