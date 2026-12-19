import { Inject, Injectable } from "@nestjs/common";
import semver from "semver";

import type { Package } from "@/domain/entities/Package";
import type { AccountPackage } from "@/domain/entities/AccountPackage";
import { type IPackageRepository } from "@/domain/repositories/IPackageRepository.repo";
import { PackageRegistryService } from "@/application/services/PackageRegistry.service";
import { IncompatiblePlatformVersion, InvalidPackageType, PackageNotFound } from "@/application/errors/services/Package.error";

/** What reading a library package's versions takes: its name, registry and token. */
export type PackageSource = Pick<AccountPackage, "name" | "registry" | "token">;

/** A package's versions on its registry, newest first, and its "latest" dist-tag. */
export type PackageVersionList = { versions: string[]; latest: string | null };

// Picking the newest version that works with a platform reads each version's
// manifest, newest first — this many at most, before giving up.
const COMPATIBLE_SEARCH_LIMIT = 10;

/**
 * The versions of the packages in the libraries. A library keeps names; the
 * version is each workflow's — read here from the package's registry, and
 * kept in the `packages` table (a cache: a version never changes, so one read
 * serves every user; no one keeps it by hand).
 */
@Injectable()
export class PackageVersionsService {

	constructor(
		@Inject("IPackageRepository") private readonly packageRepository: IPackageRepository,
		private readonly registry: PackageRegistryService,
	) {}

	/**
	 * A version of the package — its schema, its platform range…
	 * @throws the registry's errors (see PackageRegistryService.fetchPackage).
	 */
	async get(source: PackageSource, version: string): Promise<Package> {

		const cached = await this.packageRepository.findByNameVersion(source.name, version);
		if (cached) return cached;

		const pkg = await this.registry.fetchPackage(`${source.name}@${version}`, this.registryOf(source), source.token ?? undefined);
		return this.store(pkg);

	}

	/** Caches a version read from a registry (once: another request may have stored it meanwhile). */
	async store(pkg: Package): Promise<Package> {
		const known = await this.packageRepository.findByNameVersion(pkg.spec, pkg.version);
		if (known) return known;
		try {
			return await this.packageRepository.save(pkg);
		} catch (error) {
			const raced = await this.packageRepository.findByNameVersion(pkg.spec, pkg.version);
			if (raced) return raced;
			throw error;
		}
	}

	/**
	 * Every version its registry has, newest first. With the registry down, the
	 * versions the cache has.
	 * @throws the registry's errors when the cache has none either.
	 */
	async list(source: PackageSource): Promise<PackageVersionList> {
		try {
			const described = await this.registry.describePackage(source.name, this.registryOf(source), source.token ?? undefined);
			return { versions: described.versions.map(({ version }) => version), latest: described.latest };
		} catch (error) {
			const cached = (await this.packageRepository.findAllByName(source.name))
				.map((pkg) => pkg.version)
				.filter((version) => semver.valid(version))
				.sort(semver.rcompare);
			if (cached.length === 0) throw error;
			return { versions: cached, latest: cached[0] };
		}
	}

	/** Whether a version builds against the platform version (its `dependences.platform` accepts it). */
	worksWith(pkg: Package, platform: string): boolean {
		// A prerelease platform (1.6.1-dev.0) is in a package's range like its release.
		return !pkg.platform || semver.satisfies(platform, pkg.platform, { includePrerelease: true });
	}

	/**
	 * The newest version that builds against `platform` — "latest" first when
	 * it does, then the rest newest first (prereleases last).
	 * @throws IncompatiblePlatformVersion when none of them does.
	 */
	async newestFor(source: PackageSource, platform: string, type?: Package["type"]): Promise<Package> {

		const { versions, latest } = await this.list(source);
		const stable = versions.filter((version) => !semver.prerelease(version));
		const order = [...new Set([...(latest ? [latest] : []), ...stable, ...versions])];

		for (const version of order.slice(0, COMPATIBLE_SEARCH_LIMIT)) {
			const pkg = await this.get(source, version);
			if (type && pkg.type !== type) throw new InvalidPackageType();
			if (this.worksWith(pkg, platform)) return pkg;
		}

		throw new IncompatiblePlatformVersion();

	}

	/** The newest known version — "latest", or the newest when there's no dist-tag. */
	async latest(source: PackageSource): Promise<Package> {
		const { versions, latest } = await this.list(source);
		const version = latest ?? versions[0];
		if (!version) throw new PackageNotFound();
		return this.get(source, version);
	}

	/**
	 * What describes the package in the library (its name, description, credential
	 * types…): the newest version the cache has — read from the registry ("latest")
	 * only when it has none. Null when neither has one.
	 */
	async newestKnown(source: PackageSource): Promise<Package | null> {
		const cached = (await this.packageRepository.findAllByName(source.name))
			.filter((pkg) => semver.valid(pkg.version))
			.sort((a, b) => semver.rcompare(a.version, b.version))[0];
		if (cached) return cached;
		return this.latest(source).catch(() => null);
	}

	private registryOf(source: PackageSource): string | undefined {
		return source.registry || undefined;
	}

}
