import { Inject, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";

import { type IUserRepository } from "@/domain/repositories/IUserRepository.repo";
import { type IAccountPackageRepository } from "@/domain/repositories/IAccountPackageRepository.repo";
import { type IDefaultPackageOfferRepository } from "@/domain/repositories/IDefaultPackageOfferRepository.repo";
import type { Package } from "@/domain/entities/Package";
import { AccountPackage } from "@/domain/entities/AccountPackage";
import { AddPackageUseCase, packageNameOf } from "@/application/use-cases/package/AddPackage.use-case";
import { DEFAULT_PACKAGES, type DefaultPackageEntry } from "@/config/default-packages";


/**
 * Installs the default packages (config/default-packages.json) a user wasn't
 * offered yet — all of them for a new account (RegisterUser), and on every
 * start the ones an update added to the list.
 *
 * In two steps: every pending one is read from its registry (in parallel,
 * nothing written yet — to know it's there, and whether it's a board or a
 * component), then the ones that came go into the library at once, by name
 * (IAccountPackageRepository.addAll), and the offers in one more insert.
 *
 * Each is offered once (IDefaultPackageOfferRepository): one the user already
 * has is only recorded; one they removed isn't installed again.
 * One that can't be read (its registry is down…) isn't recorded, so the next
 * start tries it again.
 */
@Injectable()
export class SyncDefaultPackagesUseCase implements OnApplicationBootstrap {

	private readonly logger = new Logger(SyncDefaultPackagesUseCase.name);

	constructor(
		@Inject("IUserRepository") private readonly userRepository: IUserRepository,
		@Inject("IAccountPackageRepository") private readonly accountPackageRepository: IAccountPackageRepository,
		@Inject("IDefaultPackageOfferRepository") private readonly offerRepository: IDefaultPackageOfferRepository,
		private readonly addPackageUseCase: AddPackageUseCase,
	) {}

	// In the background: installing reads from the registry, the start doesn't wait for it.
	onApplicationBootstrap() {
		void this.syncAll().catch((error) => this.logger.error("Couldn't sync the default packages", error));
	}

	private async syncAll(): Promise<void> {
		for (const userId of await this.userRepository.findAllIds()) await this.execute(userId);
	}

	/** Installs the default packages the user wasn't offered yet — stored all at once. */
	async execute(userId: string): Promise<void> {

		const offered = new Set(await this.offerRepository.findNamesByUser(userId));
		const pending = DEFAULT_PACKAGES.filter((pkg) => !offered.has(packageNameOf(pkg.spec)));
		if (pending.length === 0) return;

		const library = new Set((await this.accountPackageRepository.findAllByUser(userId)).map((entry) => entry.name));
		const owned = pending.filter((pkg) => library.has(packageNameOf(pkg.spec)));
		const missing = pending.filter((pkg) => !library.has(packageNameOf(pkg.spec)));

		const resolved = await this.resolveAll(missing);

		if (resolved.length > 0) {
			await this.accountPackageRepository.addAll(
				userId,
				resolved.map(({ entry, pkg }) => AccountPackage.create({ userId, name: pkg.spec, registry: entry.registry ?? "", type: pkg.type, token: entry.token })),
			);
			for (const { pkg } of resolved) this.addPackageUseCase.recordAdded(pkg);
			this.logger.log(`Installed the default packages ${resolved.map(({ entry }) => entry.name).join(", ")}`);
		}

		await this.offerRepository.saveAll(userId, [...owned, ...resolved.map(({ entry }) => entry)].map((pkg) => packageNameOf(pkg.spec)));

	}

	// Each one read from its registry, at the same time — those that failed are left out (and logged).
	private async resolveAll(entries: DefaultPackageEntry[]): Promise<{ entry: DefaultPackageEntry; pkg: Package }[]> {

		const results = await Promise.allSettled(entries.map((entry) => this.addPackageUseCase.resolve(entry.spec, entry.registry, entry.token)));

		return results.flatMap((result, index) => {
			const entry = entries[index];
			if (result.status === "fulfilled") return [{ entry, pkg: result.value }];
			const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
			this.logger.warn(`Couldn't install the default package ${entry.name} — trying again on the next start: ${reason}`);
			return [];
		});

	}

}
