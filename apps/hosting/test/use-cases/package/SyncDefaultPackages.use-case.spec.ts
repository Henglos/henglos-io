jest.mock('@/config/default-packages', () => ({
	DEFAULT_PACKAGES: [
		{ spec: '@henglosio/esp32', name: 'ESP32' },
		{ spec: '@henglosio/oled', name: 'OLED', token: 'secret' },
		{ spec: '@henglosio/servo', name: 'Servo' },
		{ spec: '@henglosio/down', name: 'Down' },
	],
}));
// AddPackage's module graph reaches @henglosio/shared, whose CJS build pulls uuid (ESM-only).
jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));

import { SyncDefaultPackagesUseCase } from '@/application/use-cases/package/SyncDefaultPackages.use-case';

const pkgOf = (spec: string) => ({ spec, version: '1.0.0', type: spec.includes('esp32') ? 'board' : 'component' });

describe('SyncDefaultPackagesUseCase', () => {

	const setup = (offered: string[], library: string[]) => {
		const accountPackages = {
			findAllByUser: jest.fn().mockResolvedValue(library.map(name => ({ name }))),
			addAll: jest.fn().mockImplementation(async (_userId: string, entries: unknown[]) => entries),
		};
		const offers = { findNamesByUser: jest.fn().mockResolvedValue(offered), saveAll: jest.fn() };
		const addPackage = {
			resolve: jest.fn().mockImplementation(async (spec: string) => {
				if (spec === '@henglosio/down') throw new Error('registry down');
				return pkgOf(spec);
			}),
			recordAdded: jest.fn(),
		};
		const useCase = new SyncDefaultPackagesUseCase({} as never, accountPackages as never, offers as never, addPackage as never);
		return { useCase, accountPackages, offers, addPackage };
	};

	it('stores every pending one at once — not one save per package', async () => {
		const { useCase, accountPackages, offers, addPackage } = setup(['@henglosio/servo'], ['@henglosio/esp32']);

		await useCase.execute('u1');

		// Read from the registry: only the ones the user neither was offered nor has.
		expect(addPackage.resolve.mock.calls.map(([spec]) => spec).sort()).toEqual(['@henglosio/down', '@henglosio/oled']);

		// One batch for the library — by name, the token kept…
		expect(accountPackages.addAll).toHaveBeenCalledTimes(1);
		expect(accountPackages.addAll).toHaveBeenCalledWith('u1', [
			expect.objectContaining({ userId: 'u1', name: '@henglosio/oled', registry: '', type: 'component', token: 'secret' }),
		]);
		expect(addPackage.recordAdded).toHaveBeenCalledTimes(1);

		// …and one for the offers: the one already in the library and the one installed — not the one that failed.
		expect(offers.saveAll).toHaveBeenCalledTimes(1);
		expect(offers.saveAll.mock.calls[0][1].sort()).toEqual(['@henglosio/esp32', '@henglosio/oled']);
	});

	it('for a new account, installs them all in one batch', async () => {
		const { useCase, accountPackages, offers } = setup([], []);

		await useCase.execute('u1');

		expect(accountPackages.addAll).toHaveBeenCalledTimes(1);
		expect(accountPackages.addAll.mock.calls[0][1].map((entry: { name: string }) => entry.name).sort())
			.toEqual(['@henglosio/esp32', '@henglosio/oled', '@henglosio/servo']);
		expect(offers.saveAll.mock.calls[0][1].sort()).toEqual(['@henglosio/esp32', '@henglosio/oled', '@henglosio/servo']);
	});

	it('does nothing when every one was offered', async () => {
		const { useCase, accountPackages, offers, addPackage } = setup(['@henglosio/esp32', '@henglosio/oled', '@henglosio/servo', '@henglosio/down'], []);

		await useCase.execute('u1');

		expect(addPackage.resolve).not.toHaveBeenCalled();
		expect(accountPackages.addAll).not.toHaveBeenCalled();
		expect(offers.saveAll).not.toHaveBeenCalled();
	});

	it('writes no library batch when none could be read, but still records the owned ones', async () => {
		const { useCase, accountPackages, offers } = setup(['@henglosio/oled', '@henglosio/servo'], ['@henglosio/esp32']);

		await useCase.execute('u1');

		expect(accountPackages.addAll).not.toHaveBeenCalled();
		expect(offers.saveAll).toHaveBeenCalledWith('u1', ['@henglosio/esp32']);
	});

});
