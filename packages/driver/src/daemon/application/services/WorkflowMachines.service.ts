import fs from "node:fs/promises";
import path from "node:path";
import { inject, injectable } from "tsyringe";
import { PackageService as PackageValidator, type BoardPackage, type PlatformPackage } from "@henglosio/shared";
import { resolveBoardOptions, type BoardOptionValue } from "@henglosio/workflow";
import { IRuntime, type MachineSpec } from "../../domain/interfaces/IRuntime.interface.js";
import type { Machine, StepContext, StepJob } from "@henglosio/machine";
import { PackageService } from "./PackageService.service.js";
import { WorkflowService } from "./WorkflowService.service.js";

/** A workflow's build machine, and what its steps work on. */
export type WorkflowMachine = { machine: Machine; job: StepJob; board: BoardPackage; platform: PlatformPackage };

/** The workflow's board or platform isn't installed here, or isn't a valid package. */
export class WorkflowPackagesMissing extends Error {}

// Next to the build, not in it (what's in it goes to the board): the options
// the last compile resolved — what a later compile of components prepares with.
const BUILD_OPTIONS = "build-options.json";

/**
 * The machine a workflow's steps run in — its board's image, with its board and
 * platform — from whatever runtime the driver has (IRuntime).
 */
@injectable()
export class WorkflowMachines {

	private readonly validator = new PackageValidator();

	constructor(
		@inject("IRuntime") private readonly runtime: IRuntime,
		private readonly workflows: WorkflowService,
		private readonly packages: PackageService,
	) {}

	/**
	 * The workflow's machine — made, or the one it has. `options`: what the
	 * workflow picked for its board's options; absent, the last compile's.
	 */
	async open(workflowId: string, ctx: StepContext & { info(line: string): void }, options?: Record<string, BoardOptionValue>): Promise<WorkflowMachine> {
		const { spec, board, platform } = await this.resolve(workflowId);
		const resolved = options
			? resolveBoardOptions(board.options ?? [], options)
			: await this.lastOptions(workflowId, board);
		const machine = await this.runtime.machine(spec, ctx);
		return {
			machine,
			board,
			platform,
			job: {
				board: {
					name: board.name,
					script: board.firmware.script,
					micropython: board.firmware.micropython,
					image: board.firmware.image,
					options: (board.options ?? []).map(option => ({ key: option.key, ...(option.scope ? { scope: option.scope } : {}) })),
				},
				platform: {
					version: platform.version,
					packages: platform.runtime.packages,
					files: platform.runtime.files,
				},
				options: resolved,
			},
		};
	}

	/** Keeps the options a compile resolved, for the steps after it. */
	async saveOptions(workflowId: string, options: Record<string, string>): Promise<void> {
		await fs.writeFile(this.optionsPath(workflowId), JSON.stringify(options, null, 2));
	}

	/** Whether the workflow has a machine for its board and platform as they are. */
	async exists(workflowId: string): Promise<boolean> {
		const metadata = await this.workflows.getMetadata(workflowId);
		if (!metadata.board || !metadata.platform) return false;
		const cachedBoard = await this.packages.getPackage(metadata.board.name, metadata.board.version);
		if (!cachedBoard) return false;
		const board = await this.validator.validateBoard(cachedBoard.path);
		if (!board) return false;
		return this.runtime.exists(workflowId, this.key(metadata.board, metadata.platform, board.firmware.image));
	}

	async destroy(workflowId: string): Promise<void> {
		await this.runtime.destroy(workflowId);
	}

	private async resolve(workflowId: string): Promise<{ spec: MachineSpec; board: BoardPackage; platform: PlatformPackage }> {
		if (!await this.workflows.exists(workflowId)) throw new Error("Workflow not found.");

		const metadata = await this.workflows.getMetadata(workflowId);
		if (!metadata.board || !metadata.platform) {
			const missing = !metadata.board ? "board" : "platform";
			throw new WorkflowPackagesMissing(metadata.syncError
				? `This workflow's ${missing} package isn't installed on this driver: ${metadata.syncError}`
				: `This workflow's ${missing} package isn't installed on this driver — restart it to sync again.`);
		}

		const cachedBoard = await this.packages.getPackage(metadata.board.name, metadata.board.version);
		if (!cachedBoard) throw new WorkflowPackagesMissing("Board package not found.");
		const cachedPlatform = await this.packages.getPackage(metadata.platform.name, metadata.platform.version);
		if (!cachedPlatform) throw new WorkflowPackagesMissing("Platform package not found.");

		const board = await this.validator.validateBoard(cachedBoard.path);
		if (!board) throw new WorkflowPackagesMissing("Invalid board package.");
		const platform = await this.validator.validatePlatform(cachedPlatform.path);
		if (!platform) throw new WorkflowPackagesMissing("Invalid platform package.");

		return {
			board,
			platform,
			spec: {
				workflowId,
				key: this.key(metadata.board, metadata.platform, board.firmware.image),
				image: board.firmware.image,
				mounts: { board: cachedBoard.path, platform: cachedPlatform.path },
			},
		};
	}

	// What the machine is for: the board and platform versions, and the image.
	private key(board: { name: string; version: string }, platform: { name: string; version: string }, image: string): string {
		return `${this.workflows.computePackagesHash(board, platform)}:${image}`;
	}

	private optionsPath(workflowId: string): string {
		return path.join(path.dirname(this.workflows.buildPath(workflowId)), BUILD_OPTIONS);
	}

	// The options the last compile resolved — the board's defaults when there was none.
	private async lastOptions(workflowId: string, board: BoardPackage): Promise<Record<string, string>> {
		const saved = await fs.readFile(this.optionsPath(workflowId), "utf-8").then(text => JSON.parse(text) as Record<string, string>, () => null);
		return saved ?? resolveBoardOptions(board.options ?? [], {});
	}

}
