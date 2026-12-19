import { UserNotFound } from '@/application/errors/User.error';
import { type IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import {
	type IAccountPackageRepository,
	AccountPackageFilters,
} from '@/domain/repositories/IAccountPackageRepository.repo';
import { PackageVersionsService } from '@/application/services/PackageVersions.service';
import type { AccountPackage } from '@/domain/entities/AccountPackage';
import type { PackageListItem } from '@henglosio/shared';
import { Inject, Injectable } from '@nestjs/common';

/**
 * The user's library: one entry per package, by name — described by the
 * newest version the hosting knows of it (PackageVersionsService.newestKnown).
 */
@Injectable()
export class ListPackagesUseCase {
	constructor(
		@Inject('IUserRepository')
		private readonly userRepository: IUserRepository,
		@Inject('IAccountPackageRepository')
		private readonly accountPackageRepository: IAccountPackageRepository,
		private readonly packageVersions: PackageVersionsService,
	) {}

	async execute(userId: string, filters?: AccountPackageFilters): Promise<PackageListItem[]> {
		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound();

		const library = await this.accountPackageRepository.findAllByUser(userId, filters);
		return Promise.all(library.map((entry) => this.describe(entry)));
	}

	/** A library entry as the studio lists it. */
	async describe(entry: AccountPackage): Promise<PackageListItem> {
		const newest = await this.packageVersions.newestKnown(entry);
		return {
			id: entry.id!,
			name: newest?.name ?? entry.name,
			packageName: entry.name,
			author: newest?.author ?? '',
			description: newest?.description ?? '',
			type: entry.type,
			latest: newest?.version ?? null,
		};
	}
}
