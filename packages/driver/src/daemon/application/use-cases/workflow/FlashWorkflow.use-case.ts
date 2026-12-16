import fs from "fs/promises";
import path from "path";
import { injectable } from "tsyringe";
import { installWorkflow, type BuildFiles, type InstallHost } from "@henglosio/machine";
import { type FlashTarget } from "@henglosio/shared";
import { SerialPort } from "serialport";
import { WorkflowMachines } from "../../services/WorkflowMachines.service.js";
import { WorkflowService } from "../../services/WorkflowService.service.js";
import { FlashBrokerService } from "../../services/FlashBroker.service.js";
import { UF2Drives } from "../../services/UF2Drives.service.js";
import { ReplSession } from "../../services/ReplSession.service.js";
import { TaskContext } from "../../../domain/entities/TaskContext.js";
import { WorkflowNotCompiled, WorkflowNotFound } from "../../errors/Workflow.error.js";
import { WorkflowStateService } from "../../services/WorkflowStateService.service.js";

// esptool's speed once connected — the tunnel opens the port at the REPL's
// speed, esptool raises it over RFC2217.
const FIRMWARE_FLASH_BAUDRATE = 460800;

// How long a board written by UF2 gets for its serial port to come back.
const PORT_RETURN_TIMEOUT_MS = 20_000;

/**
 * Installs a compiled workflow on the board — installWorkflow (@henglosio/machine,
 * the same in a browser), with this computer's ports: the workflow's build
 * folder, its serial ports and drives, and its build machine for the firmware.
 */
@injectable()
export class FlashWorkflowUseCase {

	constructor(
		private readonly machines: WorkflowMachines,
		private readonly workflowService: WorkflowService,
		private readonly workflowStateService: WorkflowStateService,
		private readonly flashBroker: FlashBrokerService,
		private readonly drives: UF2Drives,
	) {}

	// `target`: where and how the studio has the firmware written. Its `port` is
	// the board's REPL — checked before, the runtime installed after. A UF2 target
	// without one is a board in its bootloader: its firmware is written, and the
	// runtime installed on the port it comes back on.
	async execute(workflowId: string, target: FlashTarget, ctx: TaskContext): Promise<boolean> {
		if (!(await this.workflowService.exists(workflowId)))
			throw new WorkflowNotFound;

		if (!(await this.workflowStateService.isCompiled(workflowId)))
			throw new WorkflowNotCompiled;

		const buildPath = this.workflowService.buildPath(workflowId);
		const build: BuildFiles = {
			list: () => listFiles(buildPath),
			read: (file) => fs.readFile(path.join(buildPath, ...file.split("/"))),
		};

		const host: InstallHost = {
			openRepl: (port, timeoutMs) => ReplSession.open(port, timeoutMs),
			portFailed: async (port, err) => {
				// The board sits in its bootloader, with no serial port: its UF2 drive is there.
				if (target.method === "uf2" && await this.drives.find(target.volume)) {
					ctx.info(`${port} doesn't open, but the ${target.volume} drive is there — the board is in its bootloader.`);
					return null;
				}
				return portError(port, err);
			},
			flashFirmware: (firmware) => this.flashFirmware(workflowId, target, ctx, firmware),
		};

		await installWorkflow(build, {
			port: target.port ?? null,
			bootloader: target.method === "uf2" ? target.volume : "its drive",
		}, host, ctx);
		return true;
	}

	// The flash step in the workflow's build machine: the board's script writes a
	// MicroPython firmware by `target` (through this flash's broker) — its stock
	// one, or the one build `firmware.buildId` made — erasing the flash first
	// unless `firmware.erase` is false. Resolves to the port the board's REPL is on now.
	private async flashFirmware(workflowId: string, target: FlashTarget, ctx: TaskContext, firmware: { buildId: string; erase: boolean } | null): Promise<string> {

		// The ports before: a board written by UF2 restarts, and its serial port may
		// come back under another name.
		const before = target.method === "uf2" ? await SerialPort.list() : [];
		const broker = this.flashBroker.createSession(target);
		const { machine, job } = await this.machines.open(workflowId, ctx);

		try {
			ctx.progress("firmware");
			await machine.flash(job, {
				method: target.method,
				baudrate: target.method === "serial" ? target.baudrate ?? FIRMWARE_FLASH_BAUDRATE : FIRMWARE_FLASH_BAUDRATE,
				erase: firmware?.erase !== false,
				firmware: firmware?.buildId ?? null,
			}, broker, ctx);
		} finally {
			await broker.destroy();
			await machine.release();
		}

		return target.method === "uf2" ? this.portAfterUF2(target, before, ctx) : target.port;

	}

	// The board's serial port once the UF2 write restarted it: the target's port
	// when it comes back, or else a port that wasn't there before — the same
	// USB ids as the target's, when it was there to compare with; the only new
	// one, when it wasn't (or the target has no port).
	private async portAfterUF2(target: FlashTarget, before: Awaited<ReturnType<typeof SerialPort.list>>, ctx: TaskContext): Promise<string> {
		const original = before.find(p => p.path === target.port);
		const until = Date.now() + PORT_RETURN_TIMEOUT_MS;
		for (;;) {
			const ports = await SerialPort.list();
			if (target.port && ports.some(p => p.path === target.port)) return target.port;
			const fresh = ports.filter(p => !before.some(b => b.path === p.path));
			const match = original?.vendorId
				? fresh.find(p => p.vendorId === original.vendorId && p.productId === original.productId)
				: fresh.length === 1 ? fresh[0] : undefined;
			if (match) {
				ctx.info(target.port ? `The board came back on ${match.path}, not ${target.port}.` : `The board came up on ${match.path}.`);
				return match.path;
			}
			if (Date.now() >= until) {
				throw new Error(target.port
					? `The board didn't come back on ${target.port} after the UF2 write — pick its serial port and flash again.`
					: `No new serial port showed up after the UF2 write${fresh.length > 1 ? ` (${fresh.length} did: ${fresh.map(p => p.path).join(", ")})` : ""} — pick the board's serial port and flash again.`);
			}
			await new Promise(resolve => setTimeout(resolve, 500));
		}
	}
}

// The port couldn't be opened at all — with what to do about it.
function portError(port: string, err: unknown): Error {
	const message = err instanceof Error ? err.message : String(err);
	const hint = /error code 31\b/.test(message)
		? "the USB-serial adapter stopped responding (Windows error 31) — unplug the board and plug it back in"
		: /access denied|error code 5\b|busy/i.test(message)
			? "another program has the port open — close any serial monitor, mpremote or IDE using it"
			: "check that the board is plugged in and the port is right";
	return new Error(`Couldn't open ${port}: ${message} — ${hint}.`);
}

// Every file under `root`, as "/"-separated paths relative to it.
async function listFiles(root: string, relative = ""): Promise<string[]> {
	const files: string[] = [];
	for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
		const child = relative ? `${relative}/${entry.name}` : entry.name;
		if (entry.isDirectory()) files.push(...await listFiles(root, child));
		else files.push(child);
	}
	return files;
}
