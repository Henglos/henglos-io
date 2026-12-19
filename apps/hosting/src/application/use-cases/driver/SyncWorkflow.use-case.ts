import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "crypto";
import { type DriverSyncWorkflowsInDTO } from "@henglosio/shared";

import { OperationNotPermitted } from "@/application/errors/Auth.error";
import { DriverNotFound } from "@/application/errors/Driver.error";
import { DriverConnectionRegistry } from "@/application/services/DriverConnectionRegistry.service";
import { type IWorkflowRepository } from "@/domain/repositories/IWorkflowRepository.repo";
import { WorkflowPackagesService } from "@/application/services/WorkflowPackages.service";

/**
 * Tells a driver every workflow of its user and the packages each needs (its
 * board, the platform, its components) — so the driver installs what's
 * missing ahead of time, and drops what no workflow uses any more.
 */
@Injectable()
export class SyncWorkflowsUseCase {

	constructor(
		@Inject('IWorkflowRepository') private readonly workflowRepository: IWorkflowRepository,
		private readonly workflowPackages: WorkflowPackagesService,
		private readonly driverConnectionRegistry: DriverConnectionRegistry,
	) {}

	/**
	 * @returns The sync's id — the driver answers `workflows:sync:result` with it.
	 * @throws OperationNotPermitted when the driver isn't the user's (or isn't connected).
	 */
	async execute(userId: string, driverId: string): Promise<string> {

		if (this.driverConnectionRegistry.getByDriverId(driverId)?.userId !== userId) throw new OperationNotPermitted;

		const connection = this.driverConnectionRegistry.getByDriverId(driverId);
		if (!connection) throw new DriverNotFound;

		const workflows = await this.workflowRepository.findAllByUser(userId);

		const workflowDTOs: DriverSyncWorkflowsInDTO['workflows'] = await Promise.all(workflows.map(async (workflow) => ({
			workflowId: workflow.id!,
			packages: await this.workflowPackages.packagesOf(workflow),
		})));

		const id = randomUUID();
		this.driverConnectionRegistry.emit(driverId, 'workflows:sync', {
			id,
			workflows: workflowDTOs,
		} satisfies DriverSyncWorkflowsInDTO);
		return id;

	}

}
