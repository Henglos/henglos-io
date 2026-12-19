import { Inject, Injectable } from "@nestjs/common";
import { rsort } from "semver";

import { type IUserRepository } from "@/domain/repositories/IUserRepository.repo";
import { type IWorkflowRepository } from "@/domain/repositories/IWorkflowRepository.repo";
import { type IPackageLinkRepository } from "@/domain/repositories/IPackageLinkRepository.repo";
import { type IAccountPackageRepository } from "@/domain/repositories/IAccountPackageRepository.repo";

import { UserNotFound } from "@/application/errors/User.error";
import { OperationNotPermitted } from "@/application/errors/Auth.error";
import { InvalidPackageType, PackageNotFound } from "@/application/errors/services/Package.error";

import { CreateWorkflow } from "@henglosio/workflow";
import { PLATFORM_PACKAGE } from "@henglosio/shared";
import type { IBoardSchema } from "@henglosio/workflow";
import { Workflow } from "@/domain/entities/Workflow";
import { WorkflowNameAlreadyInUse } from "@/application/errors/Workflow.error";
import { PlatformService } from "@/application/services/Platform.service";
import { PlatformNotFound } from "@/application/errors/services/Platform.error";
import { PackageLink } from "@/domain/entities/PackageLink";
import { DriverConnectionRegistry } from "@/application/services/DriverConnectionRegistry.service";
import { TelemetryService, packageName } from "@/application/services/Telemetry.service";
import { PackageVersionsService } from "@/application/services/PackageVersions.service";
import { IncompatiblePlatformVersion } from "@/application/errors/services/Package.error";

/**
 * Creates a workflow on one of the user's boards — and tells their connected
 * drivers which packages it needs, so they get them ready.
 */
@Injectable()
export class CreateWorkflowUseCase {

	private readonly createWorkflow = new CreateWorkflow();

	constructor(
		@Inject("IUserRepository") private readonly userRepository: IUserRepository,
		@Inject("IWorkflowRepository") private readonly workflowRepository: IWorkflowRepository,
		@Inject("IPackageLinkRepository") private readonly packageLinkRepository: IPackageLinkRepository,
		@Inject("IAccountPackageRepository") private readonly accountPackageRepository: IAccountPackageRepository,
		private readonly platformService: PlatformService,
		private readonly driverConnectionRegistry: DriverConnectionRegistry,
		private readonly telemetry: TelemetryService,
		private readonly packageVersions: PackageVersionsService,
	) {}

	/**
	 * @param boardId The board's library entry (AccountPackage) id.
	 * @param boardVersion Its version — the newest that builds against the platform when not given.
	 * @param platform The platform version — the newest available when not given.
	 * @throws UserNotFound; WorkflowNameAlreadyInUse; PackageNotFound;
	 *   InvalidPackageType when it isn't a board; OperationNotPermitted;
	 *   PlatformNotFound; IncompatiblePlatformVersion when the board's version
	 *   doesn't build against the platform (or, none given, none of them does).
	 */
	async execute(userId: string, name: string, description: string, boardId: string, platform?: string, boardVersion?: string) {

		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound;

		if (await this.workflowRepository.existsByName(userId, name))
			throw new WorkflowNameAlreadyInUse;

		const boardAccountPkg = await this.accountPackageRepository.findById(boardId);
		if (!boardAccountPkg) throw new PackageNotFound;
		if (boardAccountPkg.type !== "board") throw new InvalidPackageType;
		if (boardAccountPkg.userId !== userId) throw new OperationNotPermitted;

		// None given: the newest platform available.
		platform ??= rsort(await this.platformService.list())[0];
		if (!platform) throw new PlatformNotFound("");
		const existsPlatform = await this.platformService.hasVersion(platform);
		if (!existsPlatform) throw new PlatformNotFound(platform);

		const board = boardVersion
			? await this.packageVersions.get(boardAccountPkg, boardVersion)
			: await this.packageVersions.newestFor(boardAccountPkg, platform, "board");
		if (board.type !== "board") throw new InvalidPackageType;
		if (!this.packageVersions.worksWith(board, platform)) throw new IncompatiblePlatformVersion;

		const boardLink = PackageLink.fromAccountPackage(boardAccountPkg);
		const savedBoardLink = await this.packageLinkRepository.save(boardLink);

		const workflowData = this.createWorkflow.execute(name, description, board.schema as IBoardSchema, boardAccountPkg.id!, board.version);
		let workflow = Workflow.create({
			userId,
			data:     workflowData,
			boardId:  savedBoardLink.id!,
			platform,
		});

		workflow = await this.workflowRepository.save(workflow);
		this.telemetry.capture("workflow_created", {
			platform,
			board: packageName(board.spec),
			board_version: packageName(board.spec) === "third-party" ? null : board.version,
		});

		for (const driver of this.driverConnectionRegistry.getAllByUser(userId)) {

			this.driverConnectionRegistry.emit(driver.driverId, "workflow:create", { 
				workflowId: workflow.id!, 
				packages: [
					{
						name: board.spec,
						version: board.version,
						role: "board"
					},
					{
						name: PLATFORM_PACKAGE,
						version: workflow.platform,
						role: "platform"
					}
				]
			});

		}

		return workflow;
	}
}
