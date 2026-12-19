import { Inject, Injectable } from "@nestjs/common";
import { PLATFORM_PACKAGE, type SyncPackage } from "@henglosio/shared";
import { isCoreComponent } from "@henglosio/workflow";

import type { Workflow } from "@/domain/entities/Workflow";
import { type IAccountPackageRepository } from "@/domain/repositories/IAccountPackageRepository.repo";

/**
 * The packages a workflow needs on a driver — its board, the platform at its
 * version, and its components — as a driver syncs them (`workflow:sync`, and a
 * compile's payload): each library entry's name, at the version the workflow
 * picked.
 */
@Injectable()
export class WorkflowPackagesService {

	constructor(
		@Inject("IAccountPackageRepository") private readonly accountPackageRepository: IAccountPackageRepository,
	) {}

	async packagesOf(workflow: Workflow): Promise<SyncPackage[]> {

		const { board, components } = workflow.data;

		// One per package: every component of a package is on the same version.
		const versions = new Map<string, string>();
		for (const component of components) {
			if (!isCoreComponent(component)) versions.set(component.packageId, component.version);
		}

		const [boardEntry, ...componentEntries] = await Promise.all([
			this.accountPackageRepository.findById(board.packageId),
			...[...versions.keys()].map((id) => this.accountPackageRepository.findById(id)),
		]);

		return [
			...(boardEntry && board.version ? [{ name: boardEntry.name, version: board.version, role: "board" as const }] : []),
			{ name: PLATFORM_PACKAGE, version: workflow.platform, role: "platform" as const },
			...componentEntries.flatMap((entry) => {
				const version = entry && versions.get(entry.id!);
				return entry && version ? [{ name: entry.name, version, role: "component" as const }] : [];
			}),
		];

	}

}
