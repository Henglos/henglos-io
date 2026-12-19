import { UserNotFound } from '@/application/errors/User.error';
import { PackageInUse, PackageNotFound } from '@/application/errors/services/Package.error';
import { OperationNotPermitted } from '@/application/errors/Auth.error';
import { type IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import { type IAccountPackageRepository } from '@/domain/repositories/IAccountPackageRepository.repo';
import { type IPackageLinkRepository } from '@/domain/repositories/IPackageLinkRepository.repo';
import { type IWorkflowRepository } from '@/domain/repositories/IWorkflowRepository.repo';
import type { DeletePackageOut } from '@henglosio/shared';
import { Inject, Injectable } from '@nestjs/common';

/** Removes a package from the user's library — every version of it. */
@Injectable()
export class DeletePackageUseCase {
	constructor(
		@Inject('IUserRepository') private readonly userRepository: IUserRepository,
		@Inject('IAccountPackageRepository') private readonly accountPackageRepository: IAccountPackageRepository,
		@Inject('IPackageLinkRepository') private readonly packageLinkRepository: IPackageLinkRepository,
		@Inject('IWorkflowRepository') private readonly workflowRepository: IWorkflowRepository,
	) {}

	/**
	 * A board can go even while workflows run on it: they're left without a
	 * board (the studio says so, and asks for one before it builds). A component
	 * in use can't go: the workflow's actions would lose their schema.
	 *
	 * @returns The workflows left without a board.
	 * @throws UserNotFound; PackageNotFound; OperationNotPermitted when it isn't
	 *   the user's; PackageInUse for a component a workflow uses.
	 */
	async execute(userId: string, accountPackageId: string): Promise<Omit<DeletePackageOut, 'status'>> {
		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound();

		const entry = await this.accountPackageRepository.findById(accountPackageId);
		if (!entry) throw new PackageNotFound();
		if (entry.userId !== userId) throw new OperationNotPermitted();
		if (await this.accountPackageRepository.isUsedAsComponent(accountPackageId)) throw new PackageInUse();

		const detached: DeletePackageOut['detached'] = [];
		for (const workflowId of await this.accountPackageRepository.findBoardWorkflowIds(accountPackageId)) {
			const workflow = await this.workflowRepository.findById(workflowId);
			if (!workflow) continue;
			await this.packageLinkRepository.detach(workflow.boardId);
			detached.push({ workflowId, name: workflow.data.name });
		}

		await this.accountPackageRepository.delete(accountPackageId);
		return { detached };
	}
}
