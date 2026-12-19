import { Inject, Injectable } from "@nestjs/common";

import { type IBoardSchema } from "@henglosio/workflow";
import { Workflow } from "@/domain/entities/Workflow";

import { WorkflowNotFound } from "@/application/errors/Workflow.error";
import { UserNotFound } from "@/application/errors/User.error";
import { OperationNotPermitted } from "@/application/errors/Auth.error";

import { type IPackageLinkRepository } from "@/domain/repositories/IPackageLinkRepository.repo";
import { type IUserRepository } from "@/domain/repositories/IUserRepository.repo";
import { type IWorkflowRepository } from "@/domain/repositories/IWorkflowRepository.repo";
import { PackageVersionsService } from "@/application/services/PackageVersions.service";

/** One workflow of the user — its board's schema refreshed from the board's version. */
@Injectable()
export class GetWorkflowUseCase {

	constructor(
		@Inject("IUserRepository") private readonly userRepository: IUserRepository,
		@Inject("IWorkflowRepository") private readonly workflowRepository: IWorkflowRepository,
		@Inject("IPackageLinkRepository") private readonly packageLinkRepository: IPackageLinkRepository,
		private readonly packageVersions: PackageVersionsService,
	) {}

	/**
	 * `boardMissing`: its board was removed from the library (DeletePackage) and the
	 * link it points at has no package left — the workflow keeps the board's
	 * last schema in `data`, but needs another board picked before it builds.
	 *
	 * @throws UserNotFound, WorkflowNotFound; OperationNotPermitted when it isn't the user's.
	 */
	async execute(userId: string, workflowId: string): Promise<{ workflow: Workflow; boardMissing: boolean }> {

		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound;

		const workflow = await this.workflowRepository.findById(workflowId);
		if (!workflow) throw new WorkflowNotFound;
		if (workflow.userId !== userId) throw new OperationNotPermitted;

		const boardLink = await this.packageLinkRepository.findById(workflow.boardId);
		const entry = boardLink?.accountPackage ?? null;
		const version = workflow.data.board.version;
		// Its registry down and the version not cached: the schema `data` keeps.
		const boardPackage = boardLink?.pkg ?? (entry && version ? await this.packageVersions.get(entry, version).catch(() => null) : null);
		if (boardLink) {
			const schema = boardPackage?.schema;
			if (schema) {
				workflow.data = {
					...workflow.data,
					board: {
						...workflow.data.board,
						base: schema as IBoardSchema,
					},
				};
			}
		}

		return { workflow, boardMissing: !boardLink?.pkg && !entry };
	}
}
