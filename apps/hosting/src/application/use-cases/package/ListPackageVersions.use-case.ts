import { Inject, Injectable } from '@nestjs/common';
import type { ListPackageVersionsOut } from '@henglosio/shared';

import { UserNotFound } from '@/application/errors/User.error';
import { PackageNotFound } from '@/application/errors/services/Package.error';
import { OperationNotPermitted } from '@/application/errors/Auth.error';

import { type IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import { type IAccountPackageRepository } from '@/domain/repositories/IAccountPackageRepository.repo';
import { PackageVersionsService } from '@/application/services/PackageVersions.service';

/**
 * Every version its registry has of a package in the user's library — to pick
 * one for a workflow — and the one to pick by default: the newest that builds
 * against the workflow's platform.
 */
@Injectable()
export class ListPackageVersionsUseCase {
	constructor(
		@Inject('IUserRepository') private readonly userRepository: IUserRepository,
		@Inject('IAccountPackageRepository') private readonly accountPackageRepository: IAccountPackageRepository,
		private readonly packageVersions: PackageVersionsService,
	) {}

	/**
	 * @param platform The hio-system version to recommend one for — none: "latest".
	 * @throws UserNotFound; PackageNotFound; OperationNotPermitted when it isn't the user's.
	 */
	async execute(userId: string, accountPackageId: string, platform?: string): Promise<ListPackageVersionsOut> {
		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound();

		const entry = await this.accountPackageRepository.findById(accountPackageId);
		if (!entry) throw new PackageNotFound();
		if (entry.userId !== userId) throw new OperationNotPermitted();

		const { versions, latest } = await this.packageVersions.list(entry);
		const recommended = platform
			? (await this.packageVersions.newestFor(entry, platform).catch(() => null))?.version ?? null
			: latest ?? versions[0] ?? null;

		return { versions, latest, recommended };
	}
}
