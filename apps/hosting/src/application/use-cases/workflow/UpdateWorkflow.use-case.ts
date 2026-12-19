import { randomUUID } from 'crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type IBoardSchema, type IComponentSchema, type IWorkflowRuntime, AddComponentToWorkflow, RemoveComponentFromWorkflow, AddActionToWorkflowComponent, RemoveActionFromWorkflowComponent, UpdateWorkflowActionConfiguration, BindWorkflowActionConfigurationOutput, SetWorkflowActionConfigurationCode, SetWorkflowActionNotes, RenameWorkflowAction, SetWorkflowActionDisabled, SetWorkflowActionPassContext, SetPlatformSetting, SetBoardOption, AddWorkflowVariable, UpdateWorkflowVariable, RemoveWorkflowVariable, BindWorkflowActionConfigurationVariable } from '@henglosio/workflow';
import { CreateBoard, ChangePackageVersion, findAddableComponent, findNodeSchema } from '@henglosio/workflow';
import { hmutate } from 'hmutate';
import {
	UpdateWorkflowMetadataOperationSchema,
	ChangeBoardOperationSchema,
	ChangePackageVersionOperationSchema,
	ChangePlatformOperationSchema,
	SetPlatformSettingOperationSchema,
	SetBoardOptionOperationSchema,
	AddComponentOperationSchema,
	RemoveComponentOperationSchema,
	AddActionOperationSchema,
	RemoveActionOperationSchema,
	AddConnectionOperationSchema,
	RemoveConnectionOperationSchema,
	UpdateActionConfigurationOperationSchema,
	BindActionConfigurationOutputOperationSchema,
	SetActionConfigurationCodeOperationSchema,
	SetActionNotesOperationSchema,
	RenameActionOperationSchema,
	SetActionDisabledOperationSchema,
	SetActionPassContextOperationSchema,
	AddVariableOperationSchema,
	UpdateVariableOperationSchema,
	RemoveVariableOperationSchema,
	BindActionConfigurationVariableOperationSchema,
	type UpdateWorkflowIn,
} from '@henglosio/shared';

import { type IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import { type IWorkflowRepository } from '@/domain/repositories/IWorkflowRepository.repo';
import { type IAccountPackageRepository } from '@/domain/repositories/IAccountPackageRepository.repo';
import { type IPackageLinkRepository } from '@/domain/repositories/IPackageLinkRepository.repo';

import { UserNotFound } from '@/application/errors/User.error';
import { OperationNotPermitted } from '@/application/errors/Auth.error';
import { WorkflowNotFound, ActionNotFound, WorkflowNameAlreadyInUse } from '@/application/errors/Workflow.error';
import { PackageLink } from '@/domain/entities/PackageLink';
import type { AccountPackage } from '@/domain/entities/AccountPackage';
import type { Package } from '@/domain/entities/Package';
import { PackageVersionsService } from '@/application/services/PackageVersions.service';
import {
	InvalidPackageType,
	PackageNotFound,
	IncompatiblePlatformVersion,
} from '@/application/errors/services/Package.error';
import { PlatformNotFound } from '@/application/errors/services/Platform.error';
import { DriverConnectionRegistry } from '@/application/services/DriverConnectionRegistry.service';
import { PlatformService } from '@/application/services/Platform.service';
import { WorkflowCollabService } from '@/application/services/WorkflowCollab.service';
import { WorkflowPackagesService } from '@/application/services/WorkflowPackages.service';
import { TelemetryService, packageName } from "@/application/services/Telemetry.service";

type UpdateWorkflowInput = UpdateWorkflowIn;

/**
 * Every change to a workflow made through the HTTP API: a patch of
 * operations (rename, add an action, connect two, change the board, add a
 * component, set a config…), applied in order with @henglosio/workflow's use
 * cases. When the workflow is open in the studio, the patch is applied to its
 * live collaborative doc and merged into it, so concurrent edits survive.
 */
@Injectable()
export class UpdateWorkflowUseCase {
	private readonly createBoard = new CreateBoard();
	private readonly changePackageVersion = new ChangePackageVersion();
	private readonly addComponentToWorkflow = new AddComponentToWorkflow();
	private readonly removeComponentFromWorkflow = new RemoveComponentFromWorkflow();
	private readonly addActionToWorkflowComponent = new AddActionToWorkflowComponent();
	private readonly removeActionFromWorkflowComponent = new RemoveActionFromWorkflowComponent();
	private readonly updateWorkflowActionConfiguration = new UpdateWorkflowActionConfiguration();
	private readonly bindWorkflowActionConfigurationOutput = new BindWorkflowActionConfigurationOutput();
	private readonly setWorkflowActionConfigurationCode = new SetWorkflowActionConfigurationCode();
	private readonly setWorkflowActionNotes = new SetWorkflowActionNotes();
	private readonly renameWorkflowAction = new RenameWorkflowAction();
	private readonly setWorkflowActionDisabled = new SetWorkflowActionDisabled();
	private readonly setWorkflowActionPassContext = new SetWorkflowActionPassContext();
	private readonly setPlatformSetting = new SetPlatformSetting();
	private readonly setBoardOption = new SetBoardOption();
	private readonly addWorkflowVariable = new AddWorkflowVariable();
	private readonly updateWorkflowVariable = new UpdateWorkflowVariable();
	private readonly removeWorkflowVariable = new RemoveWorkflowVariable();
	private readonly bindWorkflowActionConfigurationVariable = new BindWorkflowActionConfigurationVariable();

	constructor(
		private readonly driverConnectionRegistry: DriverConnectionRegistry,
		private readonly platformService: PlatformService,
		private readonly collab: WorkflowCollabService,
		@Inject('IUserRepository')
		private readonly userRepository: IUserRepository,
		@Inject('IWorkflowRepository')
		private readonly workflowRepository: IWorkflowRepository,
		@Inject('IAccountPackageRepository')
		private readonly accountPackageRepository: IAccountPackageRepository,
		@Inject('IPackageLinkRepository')
		private readonly packageLinkRepository: IPackageLinkRepository,
		private readonly telemetry: TelemetryService,
		private readonly workflowPackages: WorkflowPackagesService,
		private readonly packageVersions: PackageVersionsService,
	) {}

	// A library entry of the user's, of the kind asked for.
	private async libraryEntry(userId: string, id: string, type: AccountPackage['type']): Promise<AccountPackage> {
		const entry = await this.accountPackageRepository.findById(id);
		if (!entry) throw new PackageNotFound();
		if (entry.userId !== userId) throw new OperationNotPermitted();
		if (entry.type !== type) throw new InvalidPackageType();
		return entry;
	}

	// A version of it: the one asked for, else the newest that builds against `platform`.
	private async versionOf(entry: AccountPackage, platform: string, version?: string): Promise<Package> {
		const pkg = version ? await this.packageVersions.get(entry, version) : await this.packageVersions.newestFor(entry, platform, entry.type);
		if (pkg.type !== entry.type) throw new InvalidPackageType();
		return pkg;
	}

	// The version must be published, and inside the platform range every
	// package of the workflow declares (its manifest's dependences.platform) —
	// otherwise the board would run components built against another runtime.
	private async assertPlatformSupported(version: string, data: IWorkflowRuntime): Promise<void> {
		const available = await this.platformService.list();
		if (!available.includes(version)) throw new PlatformNotFound(version);

		// Each package once, at the version the workflow has it on.
		const used = new Map([[data.board.packageId, data.board.version], ...data.components.map(c => [c.packageId, c.version] as const)]);
		for (const [packageId, packageVersion] of used) {
			const entry = packageVersion ? await this.accountPackageRepository.findById(packageId) : null;
			if (!entry) continue;
			if (!this.packageVersions.worksWith(await this.packageVersions.get(entry, packageVersion), version)) throw new IncompatiblePlatformVersion;
		}
	}

	/**
	 * @param updates.patch The operations, applied in order — all or nothing.
	 * @throws UserNotFound, WorkflowNotFound; OperationNotPermitted when it
	 *   isn't the user's; the operations' own errors (a name in use, a package
	 *   not found, an incompatible platform…).
	 */
	async execute(
		userId: string,
		workflowId: string,
		updates: UpdateWorkflowInput,
	) {
		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound();

		const workflow = await this.workflowRepository.findById(workflowId);
		if (!workflow) throw new WorkflowNotFound();
		if (workflow.userId !== userId) throw new OperationNotPermitted();

		let shouldSyncDrivers = false;

		// If the workflow is open in the studio, its live collab doc is ahead of
		// the stored JSON — mutate that instead, and merge the result back below.
		const snapshot = this.collab.snapshot(workflow.id!);
		const mutate = hmutate(snapshot?.data ?? workflow.data, updates.patch);

		// Note: use `ctx.target`, not `ctx.document` — hmutate keeps
		// `ctx.document` pointing at the ORIGINAL document (from before any of
		// the patch's operations), while `ctx.target` is the document already
		// updated by the earlier operations of the same request. With a
		// one-operation patch it never made a difference (document == target),
		// but with several operations in the same patch (e.g. removing a
		// connection and creating two new ones) `ctx.document` makes each
		// operation rebuild from the original state, dropping what the earlier
		// ones did.

		mutate.operator(UpdateWorkflowMetadataOperationSchema, async (ctx) => {
			const current = ctx.target as unknown as IWorkflowRuntime;
			const { name, description } = ctx.patch;
			// Names are unique per user (see CreateWorkflow) — keeping its own is fine.
			if (name !== undefined && name !== current.name && await this.workflowRepository.existsByName(userId, name)) {
				throw new WorkflowNameAlreadyInUse();
			}
			return {
				...current,
				...(name !== undefined && { name }),
				...(description !== undefined && { description }),
			} as unknown;
		});

		// The board's package, linked to the workflow after the patch — see below.
		let boardChange: { entry: AccountPackage; pkg: Package } | null = null;

		mutate.operator(ChangeBoardOperationSchema, async (ctx) => {
			const entry = await this.libraryEntry(userId, ctx.patch.packageId, 'board');
			const pkg = await this.versionOf(entry, workflow.platform, ctx.patch.version);

			boardChange = { entry, pkg };

			const boardRuntime = this.createBoard.execute(
				pkg.schema as IBoardSchema,
				entry.id!,
				pkg.version,
			);

			shouldSyncDrivers = true;

			const currentRuntime = ctx.target as unknown as IWorkflowRuntime;
			const board = packageName(pkg.spec);
			this.telemetry.capture("board_changed", { board, board_version: board === "third-party" ? null : pkg.version });
			return { ...currentRuntime, board: boardRuntime } as unknown;
		});

		mutate.operator(AddComponentOperationSchema, async (ctx) => {
			const current = ctx.target as unknown as IWorkflowRuntime;
			const entry = await this.libraryEntry(userId, ctx.patch.packageId, 'component');
			// Every component of a package is on one version — the one it already has.
			const inUse = current.components.find(c => c.packageId === entry.id && c.version)?.version;
			const pkg = await this.versionOf(entry, workflow.platform, inUse ?? ctx.patch.version);
			if (!this.packageVersions.worksWith(pkg, workflow.platform)) throw new IncompatiblePlatformVersion();

			const { workflow: updatedRuntime } = this.addComponentToWorkflow.execute(
				current,
				pkg.schema as IComponentSchema,
				entry.id!,
				pkg.version,
			);

			shouldSyncDrivers = true;
			const name = packageName(pkg.spec);
			this.telemetry.capture("component_added", { package: name, version: name === "third-party" ? null : pkg.version });

			return updatedRuntime as unknown;
		});

		mutate.operator(ChangePackageVersionOperationSchema, async (ctx) => {
			const current = ctx.target as unknown as IWorkflowRuntime;
			const isBoard = current.board.packageId === ctx.patch.packageId;
			if (!isBoard && !current.components.some(c => c.packageId === ctx.patch.packageId)) throw new PackageNotFound();

			const entry = await this.libraryEntry(userId, ctx.patch.packageId, isBoard ? 'board' : 'component');
			const pkg = await this.versionOf(entry, workflow.platform, ctx.patch.version);
			if (!this.packageVersions.worksWith(pkg, workflow.platform)) throw new IncompatiblePlatformVersion();

			shouldSyncDrivers = true;
			return this.changePackageVersion.execute(current, entry.id!, pkg.version, pkg.schema) as unknown;
		});

		mutate.operator(RemoveComponentOperationSchema, async (ctx) => {
			const currentRuntime = ctx.target as unknown as IWorkflowRuntime;
			const removedComponent = currentRuntime.components.find(c => c.id === ctx.patch.componentId);

			const { workflow: updatedRuntime } = this.removeComponentFromWorkflow.execute(
				currentRuntime,
				ctx.patch.componentId,
			);

			if (removedComponent && !updatedRuntime.components.some(c => c.packageId === removedComponent.packageId)) {
				shouldSyncDrivers = true;
			}

			return updatedRuntime as unknown;
		});

		mutate.operator(AddActionOperationSchema, async (ctx) => {
			const currentRuntime = ctx.target as unknown as IWorkflowRuntime;
			// The built-in Logic component is offered before it's in the workflow.
			const component = findAddableComponent(currentRuntime, ctx.patch.componentId);
			if (!component) return ctx.target;

			// An action of it, or one of its triggers.
			const actionSchema = findNodeSchema(component, ctx.patch.actionName);
			if (!actionSchema) throw new ActionNotFound();

			const { workflow: updatedRuntime } = this.addActionToWorkflowComponent.execute(
				currentRuntime,
				ctx.patch.componentId,
				actionSchema,
			);

			return updatedRuntime as unknown;
		});

		mutate.operator(BindActionConfigurationOutputOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			const updated = this.bindWorkflowActionConfigurationOutput.execute(
				runtime,
				ctx.patch.componentId,
				ctx.patch.actionId,
				ctx.patch.configurationId,
				ctx.patch.sourceActionId,
				ctx.patch.outputName,
			);
			return updated as unknown;
		});

		mutate.operator(SetActionConfigurationCodeOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			const updated = this.setWorkflowActionConfigurationCode.execute(
				runtime,
				ctx.patch.componentId,
				ctx.patch.actionId,
				ctx.patch.configurationId,
				ctx.patch.code,
			);
			return updated as unknown;
		});

		mutate.operator(SetActionNotesOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			const updated = this.setWorkflowActionNotes.execute(
				runtime,
				ctx.patch.componentId,
				ctx.patch.actionId,
				ctx.patch.notes,
			);
			return updated as unknown;
		});

		mutate.operator(RenameActionOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			return this.renameWorkflowAction.execute(runtime, ctx.patch.componentId, ctx.patch.actionId, ctx.patch.alias) as unknown;
		});

		mutate.operator(SetActionDisabledOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			return this.setWorkflowActionDisabled.execute(
				runtime,
				ctx.patch.componentId,
				ctx.patch.actionId,
				ctx.patch.disabled,
			) as unknown;
		});

		mutate.operator(SetActionPassContextOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			return this.setWorkflowActionPassContext.execute(
				runtime,
				ctx.patch.componentId,
				ctx.patch.actionId,
				ctx.patch.passContext,
			) as unknown;
		});

		mutate.operator(SetPlatformSettingOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			return this.setPlatformSetting.execute(runtime, ctx.patch.key, ctx.patch.value) as unknown;
		});

		mutate.operator(SetBoardOptionOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			return this.setBoardOption.execute(runtime, ctx.patch.key, ctx.patch.value) as unknown;
		});

		mutate.operator(AddVariableOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			return this.addWorkflowVariable.execute(runtime, ctx.patch.variable).workflow as unknown;
		});

		mutate.operator(UpdateVariableOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			const { name, type, initial, shape } = ctx.patch;
			return this.updateWorkflowVariable.execute(runtime, ctx.patch.variableId, { name, type, initial, shape }) as unknown;
		});

		mutate.operator(RemoveVariableOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			return this.removeWorkflowVariable.execute(runtime, ctx.patch.variableId) as unknown;
		});

		mutate.operator(BindActionConfigurationVariableOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			return this.bindWorkflowActionConfigurationVariable.execute(
				runtime,
				ctx.patch.componentId,
				ctx.patch.actionId,
				ctx.patch.configurationId,
				ctx.patch.variableId,
			) as unknown;
		});

		mutate.operator(RemoveActionOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			const { workflow: updated } = this.removeActionFromWorkflowComponent.execute(
				runtime,
				ctx.patch.componentId,
				ctx.patch.actionId,
			);
			return updated as unknown;
		});

		mutate.operator(UpdateActionConfigurationOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			const updated = this.updateWorkflowActionConfiguration.execute(
				runtime,
				ctx.patch.componentId,
				ctx.patch.actionId,
				ctx.patch.configurationId,
				ctx.patch.value,
			);
			return updated as unknown;
		});

		mutate.operator(AddConnectionOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			const connections = runtime.connections ?? [];

			// Idempotent by connection id: the client generates the id up front
			// (onConnect/autosave send the same object it already put in local
			// state) and can end up submitting the same add:connection patch more
			// than once — a retried request, or two overlapping saves both
			// diffing against a not-yet-updated savedCanvas. Appending
			// unconditionally would silently persist the same connection twice,
			// which then makes every consumer keyed on connection.id (the studio
			// canvas, GenerateExecuteCommand's output-entry resolution) trip over
			// a duplicate id — see RemoveConnectionOperationSchema below, which is
			// naturally idempotent via filter() and never had this problem.
			if (connections.some(c => c.id === ctx.patch.connection.id)) {
				return runtime as unknown;
			}

			return {
				...runtime,
				connections: [...connections, ctx.patch.connection],
			} as unknown;
		});

		mutate.operator(RemoveConnectionOperationSchema, (ctx) => {
			const runtime = ctx.target as unknown as IWorkflowRuntime;
			return {
				...runtime,
				connections: runtime.connections.filter(c => c.id !== ctx.patch.connectionId),
			} as unknown;
		});

		// change:platform touches the Workflow entity, not `data` — the operator
		// only records the version; it's checked and applied after the patch,
		// against the board and components the patch left the workflow with.
		let platformChange: string | null = null;
		mutate.operator(ChangePlatformOperationSchema, (ctx) => {
			platformChange = ctx.patch.version;
			return ctx.target;
		});

		const patched = await mutate.patchAsync();

		if (platformChange !== null && platformChange !== workflow.platform) {
			await this.assertPlatformSupported(platformChange, patched as IWorkflowRuntime);
			workflow.platform = platformChange;
			shouldSyncDrivers = true;
		}

		// A new board must build against the workflow's platform, and gets its
		// own link: GetWorkflow reads the board's schema through `boardId`, so
		// without it the old board would keep showing.
		const newBoard = boardChange as { entry: AccountPackage; pkg: Package } | null;
		let replacedBoardLink: string | null = null;
		if (newBoard) {
			if (!this.packageVersions.worksWith(newBoard.pkg, workflow.platform)) throw new IncompatiblePlatformVersion;
			const link = await this.packageLinkRepository.save(PackageLink.fromAccountPackage(newBoard.entry));
			replacedBoardLink = workflow.boardId;
			workflow.boardId = link.id!;
		}
		const merged = snapshot ? await this.collab.merge(workflow.id!, snapshot, patched) : null;
		const data = merged ?? patched;
		workflow.updateData(data);

		await this.workflowRepository.update(workflow);

		// The old board's link was this workflow's alone.
		if (replacedBoardLink && replacedBoardLink !== workflow.boardId && !await this.workflowRepository.isPackageInUse(replacedBoardLink)) {
			await this.packageLinkRepository.delete(replacedBoardLink).catch(() => {});
		}

		if (shouldSyncDrivers) {
			const drivers = this.driverConnectionRegistry.getAllByUser(userId);

			const packages = await this.workflowPackages.packagesOf(workflow);

			for (const driver of drivers) {
				this.driverConnectionRegistry.emit(driver.driverId, 'workflow:sync', {
					id: randomUUID(),
					workflowId: workflow.id,
					packages,
				});
			}
		}

		return workflow;

	}
}
