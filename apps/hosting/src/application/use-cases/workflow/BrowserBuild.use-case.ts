import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import * as YAML from "yaml";
import { PlatformManifestSchema, buildRecordProgram, type BrowserRecordOut, type BrowserRuntimeOut } from "@henglosio/shared";
import type { IBoardBrowser } from "@henglosio/workflow";

import { PlatformService } from "@/application/services/Platform.service";
import { readTarEntry } from "@/application/services/Tarball";
import { WorkflowCollabService } from "@/application/services/WorkflowCollab.service";
import { ActionNotFound, BoardNotForBrowser, BrowserFirmwareUnavailable } from "@/application/errors/Workflow.error";
import { BuildBoardInstall } from "../tasks/BuildBoardInstall";
import { GetWorkflowUseCase } from "./GetWorkflow.use-case";

// A board's firmware image is a few MB; anything this big isn't one.
const FIRMWARE_MAX_BYTES = 32 * 1024 * 1024;
// Images kept in memory, by sha256 — a handful of boards, a few MB each.
const FIRMWARE_CACHE_SIZE = 16;

/**
 * What the studio needs to compile and flash a workflow in the browser — no
 * driver: its platform (the runtime it compiles to .mpy with mpy-cross in
 * WebAssembly) and its board's ready firmware (the board manifest's `browser`).
 * Each is the workflow's own: nothing here fetches what a workflow doesn't use.
 */
@Injectable()
export class BrowserBuildUseCase {

	private readonly runtimes = new Map<string, BrowserRuntimeOut>();
	private readonly firmwares = new Map<string, Promise<Buffer>>();

	constructor(
		private readonly getWorkflow: GetWorkflowUseCase,
		private readonly platformService: PlatformService,
		private readonly collab: WorkflowCollabService,
		private readonly boardInstall: BuildBoardInstall,
	) {}

	/**
	 * The workflow's platform: its version and what its runtime is.
	 *
	 * @throws WorkflowNotFound/OperationNotPermitted (GetWorkflowUseCase), PlatformNotFound.
	 */
	async runtime(userId: string, workflowId: string): Promise<BrowserRuntimeOut> {
		const { workflow } = await this.getWorkflow.execute(userId, workflowId);
		const cached = this.runtimes.get(workflow.platform);
		if (cached) return cached;

		const manifest = readTarEntry(await this.platformService.fetch(workflow.platform), "package/manifest.yaml");
		const parsed = PlatformManifestSchema.parse(YAML.parse(manifest ?? ""));
		const out: BrowserRuntimeOut = {
			version: parsed.version,
			packages: parsed.runtime.packages,
			files: parsed.runtime.files,
		};
		// Published versions don't change.
		this.runtimes.set(workflow.platform, out);
		return out;
	}

	/**
	 * What Play stores on the board from the browser: the program's frames,
	 * what the board needs for it — the components, the attached files, the
	 * values of the credentials picked (the user's own, as a driver gets them)
	 * — and the components' sources, for the browser to compile.
	 *
	 * @throws WorkflowNotFound/OperationNotPermitted (GetWorkflowUseCase),
	 *   ActionNotFound for a workflow with nothing to run; BuildBoardInstall's errors.
	 */
	async record(userId: string, workflowId: string): Promise<BrowserRecordOut> {
		// Whose it is first; then the live collab doc flushed, so the program is what's on screen.
		await this.getWorkflow.execute(userId, workflowId);
		await this.collab.persistNow(workflowId);
		const { workflow } = await this.getWorkflow.execute(userId, workflowId);

		const frames = buildRecordProgram(workflow.data);
		if (frames.length === 0) throw new ActionNotFound();
		const install = await this.boardInstall.execute(userId, workflowId, workflow.data);
		const sources = await this.boardInstall.sources(workflow.data);

		return {
			frames: frames.map(frame => Buffer.from(frame).toString("base64")),
			install: {
				...install,
				files: install.files.map(file => ({ path: file.path, sha256: file.sha256, data: Buffer.from(file.data).toString("base64") })),
			},
			sources,
		};
	}

	/** The workflow's platform package (.tgz), as published. */
	async platform(userId: string, workflowId: string): Promise<Buffer> {
		const { workflow } = await this.getWorkflow.execute(userId, workflowId);
		return this.platformService.fetch(workflow.platform);
	}

	/**
	 * The workflow's board's ready firmware — downloaded here (its host, as a
	 * rule, doesn't let a browser fetch it) and checked against its sha256.
	 *
	 * @throws BoardNotForBrowser, BrowserFirmwareUnavailable.
	 */
	async firmware(userId: string, workflowId: string): Promise<{ data: Buffer; name: string }> {
		const { workflow } = await this.getWorkflow.execute(userId, workflowId);
		const browser: IBoardBrowser | undefined = workflow.data.board.base.browser;
		if (!browser) throw new BoardNotForBrowser();

		const { url, sha256 } = browser.firmware;
		let pending = this.firmwares.get(sha256);
		if (!pending) {
			pending = download(url, sha256);
			this.firmwares.set(sha256, pending);
			pending.catch(() => this.firmwares.delete(sha256));
			// Oldest first: a Map keeps insertion order.
			while (this.firmwares.size > FIRMWARE_CACHE_SIZE) this.firmwares.delete(this.firmwares.keys().next().value!);
		}

		const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "firmware.bin");
		return { data: await pending, name };
	}
}

async function download(url: string, sha256: string): Promise<Buffer> {
	let response: Response;
	try {
		response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
	} catch (err) {
		throw new BrowserFirmwareUnavailable(`${url}: ${(err as Error).message}`);
	}
	if (!response.ok) throw new BrowserFirmwareUnavailable(`${url}: HTTP ${response.status}`);
	if (Number(response.headers.get("content-length") ?? 0) > FIRMWARE_MAX_BYTES) {
		throw new BrowserFirmwareUnavailable(`${url}: larger than ${FIRMWARE_MAX_BYTES} bytes`);
	}

	const data = Buffer.from(await response.arrayBuffer());
	if (data.length > FIRMWARE_MAX_BYTES) throw new BrowserFirmwareUnavailable(`${url}: larger than ${FIRMWARE_MAX_BYTES} bytes`);
	const actual = createHash("sha256").update(data).digest("hex");
	if (actual !== sha256) throw new BrowserFirmwareUnavailable(`${url}: sha256 ${actual}, the board says ${sha256}`);
	return data;
}
