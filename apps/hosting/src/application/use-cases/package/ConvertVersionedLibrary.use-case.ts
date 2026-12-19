import { Inject, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import semver from "semver";
import { isCoreComponent, type IWorkflowRuntime } from "@henglosio/workflow";

import { type IAccountPackageRepository, type VersionedAccountPackage } from "@/domain/repositories/IAccountPackageRepository.repo";
import { type IPackageLinkRepository } from "@/domain/repositories/IPackageLinkRepository.repo";
import { type IWorkflowRepository } from "@/domain/repositories/IWorkflowRepository.repo";

/** Where an old library entry went: the entry its name kept, and the version it stood for. */
type Target = { survivorId: string; version: string };

const newestFirst = (a: VersionedAccountPackage, b: VersionedAccountPackage) =>
	semver.valid(a.version) && semver.valid(b.version) ? semver.rcompare(a.version, b.version) : b.version.localeCompare(a.version);

/**
 * Libraries used to keep versions — one entry per version installed, and a
 * workflow's board and components pointed at the entry of their version. Now a
 * library keeps names and the workflow keeps the version. Once, at start
 * (before the server listens), what's left of the old way is brought over:
 *
 * - each workflow's board and components get the version their entry stood
 *   for, and point at the entry their package's name keeps (the newest's);
 *   the collaborative doc's state goes — the next one is built from `data`;
 * - the other entries of that name are folded into it, their links with them.
 *
 * Nothing to do once every entry is converted (account_packages.package_id null).
 */
@Injectable()
export class ConvertVersionedLibraryUseCase implements OnApplicationBootstrap {

	private readonly logger = new Logger(ConvertVersionedLibraryUseCase.name);

	constructor(
		@Inject("IAccountPackageRepository") private readonly accountPackageRepository: IAccountPackageRepository,
		@Inject("IPackageLinkRepository") private readonly packageLinkRepository: IPackageLinkRepository,
		@Inject("IWorkflowRepository") private readonly workflowRepository: IWorkflowRepository,
	) {}

	async onApplicationBootstrap() {
		try {
			const converted = await this.execute();
			if (converted > 0) this.logger.log(`Converted ${converted} library entries to names — the versions are in the workflows now`);
		} catch (error) {
			this.logger.error("Couldn't convert the libraries to names", error);
		}
	}

	/** @returns How many old entries there were. */
	async execute(): Promise<number> {

		const versioned = await this.accountPackageRepository.findVersioned();
		if (versioned.length === 0) return 0;

		// The entries of one name in one library, newest version first: the first one stays.
		const groups = new Map<string, VersionedAccountPackage[]>();
		for (const entry of versioned) {
			const key = `${entry.userId}\u0000${entry.name}`;
			groups.set(key, [...(groups.get(key) ?? []), entry]);
		}
		const targets = new Map<string, Target>();
		for (const group of groups.values()) {
			group.sort(newestFirst);
			for (const entry of group) targets.set(entry.id, { survivorId: group[0]!.id, version: entry.version });
		}

		for (const userId of new Set(versioned.map((entry) => entry.userId))) {
			for (const workflow of await this.workflowRepository.findAllByUser(userId)) {
				const data = await this.convertWorkflow(workflow.data, targets);
				if (data) await this.workflowRepository.replaceData(workflow.id!, data);
			}
		}

		for (const group of groups.values()) {
			await this.accountPackageRepository.merge(group[0]!.id, group.slice(1).map((entry) => entry.id));
		}

		return versioned.length;

	}

	// The workflow with its packages' versions, pointing at the entries that
	// stay — null when nothing in it changes.
	private async convertWorkflow(data: IWorkflowRuntime, targets: Map<string, Target>): Promise<IWorkflowRuntime | null> {

		let changed = false;
		const convert = async <T extends { packageId: string; version?: string }>(node: T): Promise<T> => {
			const target = targets.get(node.packageId) ?? await this.throughLink(node.packageId, targets);
			if (!target) return node;
			changed = true;
			return { ...node, packageId: target.survivorId, version: node.version || target.version };
		};

		const board = await convert(data.board);
		let components = await Promise.all(data.components.map((component) => isCoreComponent(component) ? component : convert(component)));
		if (!changed) return null;

		// Two versions of one package in a workflow (two old entries): the newest for all.
		const newest = new Map<string, string>();
		for (const component of components) {
			const known = newest.get(component.packageId);
			if (!known || (semver.valid(component.version) && semver.valid(known) && semver.gt(component.version, known))) newest.set(component.packageId, component.version);
		}
		components = components.map((component) => isCoreComponent(component) ? component : { ...component, version: newest.get(component.packageId) ?? component.version });

		return { ...data, board, components };

	}

	// A workflow from before its ids were the library's kept a package link's id.
	private async throughLink(id: string, targets: Map<string, Target>): Promise<Target | undefined> {
		const entryId = (await this.packageLinkRepository.findById(id))?.accountPackage?.id;
		return entryId ? targets.get(entryId) : undefined;
	}

}
