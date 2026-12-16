import fs from "fs/promises";
import path from "path";
import { injectable } from "tsyringe";
import { FIRMWARE_INFO } from "@henglosio/machine";
import { WorkflowMachines } from "./WorkflowMachines.service.js";
import { WorkflowService } from "./WorkflowService.service.js";

/**
 * Whether a workflow is compiled — its build machine exists and was made for the
 * board and platform it has now.
 */
@injectable()
export class WorkflowStateService {

	constructor(
		private readonly machines: WorkflowMachines,
		private readonly workflowService: WorkflowService,
	) {}

	// Compiled = its build machine matches the workflow's board and platform,
	// and the runtime it built is on disk, ready to install — a firmware with
	// it frozen in (firmware.json), or its .mpy files (hio/). Components don't
	// count: sessions install them (BoardInstaller).
	async isCompiled(workflowId: string): Promise<boolean> {

		if (!await this.workflowService.exists(workflowId)) return false;
		if (!await this.machines.exists(workflowId)) return false;
		const build = this.workflowService.buildPath(workflowId);
		if (await fs.stat(path.join(build, FIRMWARE_INFO)).then(s => s.isFile(), () => false)) return true;
		return fs.stat(path.join(build, "hio")).then(s => s.isDirectory(), () => false);

	}

}
