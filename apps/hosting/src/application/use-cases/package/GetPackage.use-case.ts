import { UserNotFound } from '@/application/errors/User.error';
import { PackageNotFound } from '@/application/errors/services/Package.error';
import { OperationNotPermitted } from '@/application/errors/Auth.error';
import { type IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import { type IAccountPackageRepository } from '@/domain/repositories/IAccountPackageRepository.repo';
import { PackageVersionsService } from '@/application/services/PackageVersions.service';
import type { AccountPackage } from '@/domain/entities/AccountPackage';
import type { Package } from '@/domain/entities/Package';
import { Inject, Injectable } from '@nestjs/common';

/** One package of the user's library — and, asked for, one of its versions. */
@Injectable()
export class GetPackageUseCase {
	constructor(
		@Inject('IUserRepository') private readonly userRepository: IUserRepository,
		@Inject('IAccountPackageRepository') private readonly accountPackageRepository: IAccountPackageRepository,
		private readonly packageVersions: PackageVersionsService,
	) {}

	/** @throws UserNotFound; PackageNotFound; OperationNotPermitted when it isn't the user's. */
	async execute(userId: string, accountPackageId: string): Promise<AccountPackage> {
		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound();

		const entry = await this.accountPackageRepository.findById(accountPackageId);
		if (!entry) throw new PackageNotFound();
		if (entry.userId !== userId) throw new OperationNotPermitted();

		return entry;
	}

	/**
	 * A version of it — "latest" when none is given.
	 * @throws as execute; the registry's errors.
	 */
	async version(userId: string, accountPackageId: string, version?: string): Promise<{ entry: AccountPackage; pkg: Package }> {
		const entry = await this.execute(userId, accountPackageId);
		const pkg = version ? await this.packageVersions.get(entry, version) : await this.packageVersions.latest(entry);
		return { entry, pkg };
	}
}
