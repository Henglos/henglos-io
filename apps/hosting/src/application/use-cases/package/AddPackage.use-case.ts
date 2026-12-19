import { UserNotFound } from '@/application/errors/User.error';
import { type IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import { type IAccountPackageRepository } from '@/domain/repositories/IAccountPackageRepository.repo';
import { PackageVersionsService } from '@/application/services/PackageVersions.service';
import { Inject, Injectable } from '@nestjs/common';
import { PackageAlreadyExists } from '@/application/errors/services/Package.error';
import { AccountPackage } from '@/domain/entities/AccountPackage';
import type { Package } from '@/domain/entities/Package';
import { TelemetryService, packageName } from "@/application/services/Telemetry.service";

/** A spec's package name: `@scope/name@1.2.0` → `@scope/name`. */
export const packageNameOf = (spec: string) => spec.trim().replace(/(?!^)@.*$/, "");

/**
 * Adds a package to the user's library — by name: each workflow picks its
 * version (which platforms a version builds against is checked there). Its
 * newest version is read to know it's there and what it is: a board or a component.
 */
@Injectable()
export class AddPackageUseCase {

	constructor(
		@Inject('IUserRepository')
		private readonly userRepository: IUserRepository,

		@Inject('IAccountPackageRepository')
		private readonly accountPackageRepository: IAccountPackageRepository,

		private readonly packageVersions: PackageVersionsService,
		private readonly telemetry: TelemetryService,
	) {}

	/**
	 * @param name Its npm name — a version after it (`name@1.2.0`) is ignored.
	 * @param registry Its registry — kept with it; HIO_REGISTRY_URL (read each time) when not given.
	 * @param token To read it, for a private package — kept with it.
	 * @throws UserNotFound; PackageAlreadyExists when the library has it; the
	 *   registry's errors (see PackageRegistryService.fetchPackage).
	 */
	async execute(userId: string, name: string, registry?: string, token?: string): Promise<AccountPackage> {

		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound();

		const bare = packageNameOf(name);
		if (await this.accountPackageRepository.findByUserName(userId, bare)) throw new PackageAlreadyExists();

		const pkg = await this.resolve(bare, registry, token);
		if (pkg.spec !== bare && await this.accountPackageRepository.findByUserName(userId, pkg.spec)) throw new PackageAlreadyExists();

		const saved = await this.accountPackageRepository.save(AccountPackage.create({
			userId,
			name: pkg.spec,
			registry: registry ?? '',
			type: pkg.type,
			token,
		}));

		this.recordAdded(pkg);
		return saved;

	}

	/**
	 * A package's newest version, read from its registry (and cached) — without
	 * touching the library (SyncDefaultPackages adds a batch of them at once).
	 *
	 * @throws the registry's errors.
	 */
	resolve(name: string, registry?: string, token?: string): Promise<Package> {
		return this.packageVersions.latest({ name: packageNameOf(name), registry: registry ?? '', token: token ?? null });
	}

	/** Telemetry: a package went into a library. */
	recordAdded(pkg: Package): void {
		const name = packageName(pkg.spec);
		this.telemetry.capture("package_added", { package: name, version: name === "third-party" ? null : pkg.version, kind: pkg.type });
	}
}
