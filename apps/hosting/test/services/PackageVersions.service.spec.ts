// The service's module graph reaches @henglosio/shared, whose CJS build pulls uuid (ESM-only).
jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));

import { PackageVersionsService } from '@/application/services/PackageVersions.service';
import { AddPackageUseCase } from '@/application/use-cases/package/AddPackage.use-case';
import { Package } from '@/domain/entities/Package';
import { AccountPackage } from '@/domain/entities/AccountPackage';

const version = (v: string, platform = '^1.0.0', type: 'board' | 'component' = 'component') =>
	new Package(null, 'Led', '@henglosio/led', v, 'Ada', 'd', type, { displayName: 'Led' } as never, 'https://registry.example', platform);

const source = { name: '@henglosio/led', registry: '', token: null };

describe('PackageVersionsService', () => {

	const setup = (published: Package[], latest: string | null = published[0]?.version ?? null) => {
		const cache = new Map<string, Package>();
		const packages = {
			findByNameVersion: jest.fn(async (name: string, v: string) => cache.get(`${name}@${v}`) ?? null),
			findAllByName: jest.fn(async () => [...cache.values()]),
			save: jest.fn(async (pkg: Package) => { cache.set(`${pkg.spec}@${pkg.version}`, pkg); return pkg; }),
		};
		const registry = {
			describePackage: jest.fn(async () => ({ name: '@henglosio/led', description: '', latest, versions: published.map(pkg => ({ version: pkg.version, publishedAt: null, deprecated: null })) })),
			fetchPackage: jest.fn(async (spec: string) => {
				const found = published.find(pkg => `${pkg.spec}@${pkg.version}` === spec);
				if (!found) throw new Error(`no ${spec}`);
				return found;
			}),
		};
		return { service: new PackageVersionsService(packages as never, registry as never), packages, registry };
	};

	it('reads a version from its registry once — then from the cache', async () => {
		const { service, registry } = setup([version('1.0.0')]);

		expect((await service.get(source, '1.0.0')).version).toBe('1.0.0');
		expect((await service.get(source, '1.0.0')).version).toBe('1.0.0');
		expect(registry.fetchPackage).toHaveBeenCalledTimes(1);
		// The default registry ('' → HIO_REGISTRY_URL): none passed on.
		expect(registry.fetchPackage).toHaveBeenCalledWith('@henglosio/led@1.0.0', undefined, undefined);
	});

	it('picks the newest version that builds against the platform', async () => {
		const { service } = setup([version('3.0.0', '^3.0.0'), version('2.1.0', '^2.0.0'), version('2.0.0', '^2.0.0')]);

		expect((await service.newestFor(source, '2.4.0')).version).toBe('2.1.0');
		expect((await service.newestFor(source, '3.0.0')).version).toBe('3.0.0');
		await expect(service.newestFor(source, '9.0.0')).rejects.toMatchObject({ id: 'incompatible_platform_version' });
	});

	it('refuses a version of the wrong kind', async () => {
		const { service } = setup([version('1.0.0', '^1.0.0', 'board')]);
		await expect(service.newestFor(source, '1.0.0', 'component')).rejects.toMatchObject({ id: 'invalid_package_type' });
	});

	it('lists the cached versions when the registry is down', async () => {
		const { service, registry } = setup([version('1.0.0'), version('1.1.0')]);
		await service.get(source, '1.0.0');
		await service.get(source, '1.1.0');
		registry.describePackage.mockRejectedValueOnce(new Error('down'));

		expect(await service.list(source)).toEqual({ versions: ['1.1.0', '1.0.0'], latest: '1.1.0' });
	});

});

describe('AddPackageUseCase', () => {

	const setup = (library: AccountPackage[] = []) => {
		const users = { findById: jest.fn(async () => ({ id: 'u1' })) };
		const accountPackages = {
			findByUserName: jest.fn(async (_userId: string, name: string) => library.find(entry => entry.name === name) ?? null),
			save: jest.fn(async (entry: AccountPackage) => new AccountPackage('e1', entry.userId, entry.name, entry.registry, entry.type, entry.token)),
		};
		const versions = { latest: jest.fn(async () => version('2.0.0', '^4.0.0', 'board')) };
		const telemetry = { capture: jest.fn() };
		return { useCase: new AddPackageUseCase(users as never, accountPackages as never, versions as never, telemetry as never), accountPackages, versions };
	};

	it('adds a package by name — a version given is ignored, the registry given is kept', async () => {
		const { useCase, accountPackages, versions } = setup();

		const added = await useCase.execute('u1', '@henglosio/led@1.2.0', 'https://registry.example', 'secret');

		expect(versions.latest).toHaveBeenCalledWith({ name: '@henglosio/led', registry: 'https://registry.example', token: 'secret' });
		expect(accountPackages.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', name: '@henglosio/led', registry: 'https://registry.example', type: 'board', token: 'secret' }));
		expect(added.id).toBe('e1');
	});

	it('keeps no registry when none is given — HIO_REGISTRY_URL is read each time', async () => {
		const { useCase, accountPackages } = setup();
		await useCase.execute('u1', '@henglosio/led');
		expect(accountPackages.save).toHaveBeenCalledWith(expect.objectContaining({ registry: '' }));
	});

	it('refuses a name the library has', async () => {
		const { useCase, versions } = setup([AccountPackage.create({ userId: 'u1', name: '@henglosio/led', registry: '', type: 'component' })]);
		await expect(useCase.execute('u1', '@henglosio/led@3.0.0')).rejects.toMatchObject({ id: 'package_already_exists' });
		expect(versions.latest).not.toHaveBeenCalled();
	});

});
