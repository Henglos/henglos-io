import "reflect-metadata";      // the services are tsyringe @injectable()s
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, test } from "vitest";
import type { FlashTarget } from "@henglosio/shared";

import { FlashBrokerService, type FlashBrokerSession } from "../src/daemon/application/services/FlashBroker.service.js";
import type { UF2Drives } from "../src/daemon/application/services/UF2Drives.service.js";
import type { SerialLink, USBTunnel } from "../src/daemon/application/services/USBTunnel.service.js";

// A USB tunnel that records: the ports it lent, at what speed, and what the
// client sent through each — answering every write by echoing it to the machine.
class FakeUSBTunnel {
	open = new Map<string, { baudrate: number; written: Buffer[] }>();
	async attach(port: string, baudrate: number, toMachine: (data: Buffer) => void): Promise<SerialLink> {
		const entry = { baudrate, written: [] as Buffer[] };
		this.open.set(port, entry);
		return {
			write: (data) => { entry.written.push(data); toMachine(Buffer.from(data.toString().toUpperCase())); },
			close: async () => { this.open.delete(port); },
		};
	}
}

// A UF2 drive in a temp folder, labelled RPI-RP2: there or not, and a board
// that "restarts" — the drive goes away — once firmware.uf2 lands in it whole.
class FakeDrives {
	mounted = false;
	bootloaderCalls: string[] = [];
	appearsInBootloader = true;
	constructor(readonly folder: string, readonly size = 4096) {}
	async find(volume: string): Promise<string | null> {
		if ((volume !== "RPI-RP2" && volume !== this.folder) || !this.mounted) return null;
		const file = path.join(this.folder, "firmware.uf2");
		if (fs.existsSync(file) && fs.statSync(file).size >= this.size) { this.mounted = false; return null; }
		return this.folder;
	}
	async enterBootloader(port: string): Promise<void> {
		this.bootloaderCalls.push(port);
		if (this.appearsInBootloader) setTimeout(() => { this.mounted = true; }, 100);
	}
}

const folders: string[] = [];
afterEach(() => {
	for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

function startFlash(target: (folder: string) => FlashTarget) {
	const usb = new FakeUSBTunnel();
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "uf2-"));
	folders.push(folder);
	const drives = new FakeDrives(folder);
	const session = new FlashBrokerService(usb as unknown as USBTunnel, drives as unknown as UF2Drives).createSession(target(folder));
	const toMachine: Buffer[] = [];
	return { usb, drives, session, toMachine, send: (data: Buffer) => toMachine.push(data) };
}

const connections = (session: FlashBrokerSession) => (session as unknown as { connections: Map<number, unknown> }).connections;
const serialTarget: FlashTarget = { method: "serial", port: "COM7" };
const uf2Target = (volume: string): FlashTarget => ({ method: "uf2", port: "COM7", volume });

describe("flash broker", () => {

	test("serial: the port is lent on request, its bytes go both ways, and the release lets it go", async () => {
		const { usb, session, toMachine, send } = startFlash(() => serialTarget);
		expect(usb.open.size).toBe(0);

		const connection = await session.request(1, "serial", { baudrate: 921600 }, send);
		expect(connection).toEqual({ baudrate: 921600 });
		expect(usb.open.get("COM7")?.baudrate).toBe(115200);  // the REPL's: esptool raises it over RFC 2217

		session.bytes(1, Buffer.from("sync"));
		expect(usb.open.get("COM7")?.written.map(String)).toEqual(["sync"]);
		expect(toMachine.map(String)).toEqual(["SYNC"]);

		await session.release(1);
		expect(usb.open.size).toBe(0);
		expect(connections(session).size).toBe(0);
	});

	test("serial: the target's baudrate wins over the script's", async () => {
		const { session, send } = startFlash(() => ({ method: "serial", port: "COM7", baudrate: 115200 }));
		expect(await session.request(1, "serial", { baudrate: 921600 }, send)).toEqual({ baudrate: 115200 });
	});

	test("a method other than the target's is method_unsupported", async () => {
		const { session, send } = startFlash(() => serialTarget);
		await expect(session.request(1, "uf2", {}, send)).rejects.toMatchObject({ id: "method_unsupported" });
	});

	test("uf2: a label not mounted restarts the board through the target's port, then takes the file", async () => {
		const { drives, session, send } = startFlash(() => uf2Target("RPI-RP2"));
		const connection = await session.request(1, "uf2", { name: "firmware.uf2", size: 4096 }, send);
		expect(drives.bootloaderCalls).toEqual(["COM7"]);
		expect(connection).toEqual({ volume: drives.folder });

		session.bytes(1, Buffer.alloc(2048, 0xab));
		session.bytes(1, Buffer.alloc(2048, 0xcd));
		await session.release(1);

		const written = fs.readFileSync(path.join(drives.folder, "firmware.uf2"));
		expect(written.length).toBe(4096);
		expect(written[0]).toBe(0xab);
		expect(written[4095]).toBe(0xcd);
	});

	test("uf2: a mounted volume, by its path, is written without a restart", async () => {
		const { drives, session, send } = startFlash(folder => uf2Target(folder));
		drives.mounted = true;
		await session.request(1, "uf2", {}, send);
		session.bytes(1, Buffer.alloc(4096));
		await session.release(1);

		expect(drives.bootloaderCalls).toEqual([]);
		expect(fs.existsSync(path.join(drives.folder, "firmware.uf2"))).toBe(true);
	});

	test("uf2: a drive that never shows up is device_unavailable", async () => {
		const { drives, session, send } = startFlash(() => uf2Target("RPI-RP2"));
		drives.appearsInBootloader = false;
		await expect(session.request(1, "uf2", { timeoutMs: 300 }, send)).rejects.toMatchObject({ id: "device_unavailable" });
	});

	test("releasing what was never set up is not_found", async () => {
		const { session } = startFlash(() => serialTarget);
		await expect(session.release(9)).rejects.toMatchObject({ id: "not_found" });
	});

	test("destroy() lets go of what wasn't released", async () => {
		const { usb, session, send } = startFlash(() => serialTarget);
		await session.request(1, "serial", {}, send);
		expect(usb.open.size).toBe(1);

		await session.destroy();
		expect(usb.open.size).toBe(0);
		expect(connections(session).size).toBe(0);
	});

});
