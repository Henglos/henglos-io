import { injectable } from "tsyringe";
import type { SyncPackage, WorkflowCompileResponse } from "@henglosio/shared";
import type { BoardOptionValue } from "@henglosio/workflow";

import { TaskContext } from "../../../domain/entities/TaskContext.js";
import { WorkflowMachines } from "../../services/WorkflowMachines.service.js";
import { FsBuildOutput } from "../../../infrastructure/runtime/FsBuildOutput.js";
import { WorkflowService } from "../../services/WorkflowService.service.js";
import { SyncWorkflowUseCase } from "./SyncWorkflow.use-case.js";

/**
 * Compiles a workflow: in its build machine (the board's image, made once per
 * workflow and kept), the build step builds the runtime with the mpy-cross the
 * board's prepare returns — frozen into a MicroPython firmware when the board's
 * script builds one, else compiled to .mpy — and sends it here, into
 * WorkflowService.buildPath, where FlashWorkflowUseCase installs it from.
 * Components aren't built here: each session (Play, Run, Debug, Record)
 * installs the ones it uses — see BoardInstaller — so changing them needs no compile.
 */
@injectable()
export class CompileWorkflowUseCase {

	constructor(
		private readonly machines: WorkflowMachines,
		private readonly workflowService: WorkflowService,
		private readonly syncWorkflow: SyncWorkflowUseCase,
	) {}

	// `options`: what the workflow picked for its board's options, for the
	// board's firmware script — kept, so the steps after this one get them too.
	// `packages`: the workflow's, synced first (a workflow made or changed since
	// this driver connected) — absent from an older hosting.
	async execute(workflowId: string, ctx: TaskContext, options: Record<string, BoardOptionValue> = {}, packages?: SyncPackage[]): Promise<WorkflowCompileResponse> {

		if (packages) {
			ctx.progress("sync");
			// What isn't cached yet is installed; one that can't be fails the
			// compile with why (SyncWorkflowUseCase records it too).
			await this.syncWorkflow.execute(workflowId, packages, {
				reply: (result) => ctx.info(result.data),
				fail: (error) => ctx.log("stderr", error),
			});
		}

		// A cancel reaches the build once it runs in the machine (its step takes
		// the signal): the steps before it — sync, the image — check it in between.
		ctx.signal.throwIfAborted();

		const { machine, job, board } = await this.machines.open(workflowId, ctx, options);
		ctx.info(`Building with ${board.name}'s ${board.firmware.script}, in ${board.firmware.image}.`);

		try {
			ctx.progress("build");
			const result = await machine.build(job, new FsBuildOutput(this.workflowService.buildPath(workflowId)), ctx);
			await this.machines.saveOptions(workflowId, job.options);
			ctx.info(result.frozen
				? `Built the runtime (build ${result.buildId}) into the firmware.`
				: `Built the runtime: ${result.modules} modules.`);
		} finally {
			await machine.release();
		}

		return { compiled: true };

	}

}
