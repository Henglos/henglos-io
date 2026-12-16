import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { drizzle as drizzleSqlite } from 'drizzle-orm/better-sqlite3';
import { migrate as migrateSqlite } from 'drizzle-orm/better-sqlite3/migrator';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { Pool } from 'pg';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';

import * as sqliteSchema from '@/infrastructure/database/drizzle/sqlite/schema';
import * as pgSchema from '@/infrastructure/database/drizzle/postgres/schema';
import { UserSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/UserSqliteRepo.impl';
import { PackageSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/PackageSqliteRepo.impl';
import { AccountPackageSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/AccountPackageSqliteRepo.impl';
import { PackageLinkSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/PackageLinkSqliteRepo.impl';
import { WorkflowSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/WorkflowSqliteRepo.impl';
import { WorkflowFileSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/WorkflowFileSqliteRepo.impl';
import { CredentialSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/CredentialSqliteRepo.impl';
import { DriverSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/DriverSqliteRepo.impl';
import { DriverPairTokenSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/DriverPairTokenSqliteRepo.impl';
import { DefaultPackageOfferSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/DefaultPackageOfferSqliteRepo.impl';
import { StatsSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/StatsSqliteRepo.impl';
import { UserPostgresRepo } from '@/infrastructure/database/drizzle/postgres/UserPostgresRepo.impl';
import { PackagePostgresRepo } from '@/infrastructure/database/drizzle/postgres/PackagePostgresRepo.impl';
import { AccountPackagePostgresRepo } from '@/infrastructure/database/drizzle/postgres/AccountPackagePostgresRepo.impl';
import { PackageLinkPostgresRepo } from '@/infrastructure/database/drizzle/postgres/PackageLinkPostgresRepo.impl';
import { WorkflowPostgresRepo } from '@/infrastructure/database/drizzle/postgres/WorkflowPostgresRepo.impl';
import { WorkflowFilePostgresRepo } from '@/infrastructure/database/drizzle/postgres/WorkflowFilePostgresRepo.impl';
import { CredentialPostgresRepo } from '@/infrastructure/database/drizzle/postgres/CredentialPostgresRepo.impl';
import { DriverPostgresRepo } from '@/infrastructure/database/drizzle/postgres/DriverPostgresRepo.impl';
import { DriverPairTokenPostgresRepo } from '@/infrastructure/database/drizzle/postgres/DriverPairTokenPostgresRepo.impl';
import { DefaultPackageOfferPostgresRepo } from '@/infrastructure/database/drizzle/postgres/DefaultPackageOfferPostgresRepo.impl';
import { StatsPostgresRepo } from '@/infrastructure/database/drizzle/postgres/StatsPostgresRepo.impl';

import type { IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import type { IPackageRepository } from '@/domain/repositories/IPackageRepository.repo';
import type { IAccountPackageRepository } from '@/domain/repositories/IAccountPackageRepository.repo';
import type { IPackageLinkRepository } from '@/domain/repositories/IPackageLinkRepository.repo';
import type { IWorkflowRepository } from '@/domain/repositories/IWorkflowRepository.repo';
import type { IWorkflowFileRepository } from '@/domain/repositories/IWorkflowFileRepository.repo';
import type { ICredentialRepository } from '@/domain/repositories/ICredentialRepository.repo';
import type { IDriverRepository } from '@/domain/repositories/IDriverRepository.repo';
import type { IDriverPairTokenRepository } from '@/domain/repositories/IDriverPairTokenRepository.repo';
import type { IDefaultPackageOfferRepository } from '@/domain/repositories/IDefaultPackageOfferRepository.repo';
import type { IStatsRepository } from '@/domain/repositories/IStatsRepository.repo';
import { User } from '@/domain/entities/User';
import { Package } from '@/domain/entities/Package';
import { AccountPackage } from '@/domain/entities/AccountPackage';
import { PackageLink } from '@/domain/entities/PackageLink';
import { Workflow } from '@/domain/entities/Workflow';
import { Driver } from '@/domain/entities/Driver';
import { DriverPairToken } from '@/domain/entities/DriverPairToken';
import type { IWorkflowRuntime } from '@henglosio/workflow';

// The real connections pull in p-retry (ESM only); the repositories get a stand-in here.
jest.mock('@/infrastructure/database/drizzle/sqlite/SqliteConnection', () => ({ SqliteConnection: class {} }));
jest.mock('@/infrastructure/database/drizzle/postgres/PostgresConnection', () => ({ PostgresConnection: class {} }));

/**
 * The same scenarios against every provider's repositories — so SQLite and
 * PostgreSQL behave alike behind the interfaces. PostgreSQL runs on PGlite
 * (in memory); set HIO_TEST_POSTGRES_URL to a throwaway database to run on a
 * real server too (its public schema is dropped first).
 */

type Repos = {
	users: IUserRepository;
	packages: IPackageRepository;
	accountPackages: IAccountPackageRepository;
	links: IPackageLinkRepository;
	workflows: IWorkflowRepository;
	files: IWorkflowFileRepository;
	credentials: ICredentialRepository;
	drivers: IDriverRepository;
	pairTokens: IDriverPairTokenRepository;
	offers: IDefaultPackageOfferRepository;
	stats: IStatsRepository;
};

type Provider = { name: string; open: () => Promise<{ repos: Repos; close: () => Promise<void> }> };

const connectionTo = (db: unknown) => ({ connection: (callback: (d: unknown) => unknown) => Promise.resolve(callback(db)) }) as never;

const sqliteRepos = (c: never): Repos => ({
	users: new UserSqliteRepo(c), packages: new PackageSqliteRepo(c), accountPackages: new AccountPackageSqliteRepo(c),
	links: new PackageLinkSqliteRepo(c), workflows: new WorkflowSqliteRepo(c), files: new WorkflowFileSqliteRepo(c),
	credentials: new CredentialSqliteRepo(c), drivers: new DriverSqliteRepo(c), pairTokens: new DriverPairTokenSqliteRepo(c),
	offers: new DefaultPackageOfferSqliteRepo(c), stats: new StatsSqliteRepo(c),
});

const postgresRepos = (c: never): Repos => ({
	users: new UserPostgresRepo(c), packages: new PackagePostgresRepo(c), accountPackages: new AccountPackagePostgresRepo(c),
	links: new PackageLinkPostgresRepo(c), workflows: new WorkflowPostgresRepo(c), files: new WorkflowFilePostgresRepo(c),
	credentials: new CredentialPostgresRepo(c), drivers: new DriverPostgresRepo(c), pairTokens: new DriverPairTokenPostgresRepo(c),
	offers: new DefaultPackageOfferPostgresRepo(c), stats: new StatsPostgresRepo(c),
});

const MIGRATIONS = join(__dirname, '../../drizzle');

const PROVIDERS: Provider[] = [
	{
		name: 'sqlite',
		open: async () => {
			const dir = mkdtempSync(join(tmpdir(), 'hio-db-'));
			const sqlite = new Database(join(dir, 'db.sqlite'));
			sqlite.pragma('foreign_keys = ON');
			const db = drizzleSqlite(sqlite, { schema: sqliteSchema });
			migrateSqlite(db, { migrationsFolder: join(MIGRATIONS, 'migrations') });
			return {
				repos: sqliteRepos(connectionTo(db)),
				close: async () => { sqlite.close(); rmSync(dir, { recursive: true, force: true }); },
			};
		},
	},
	{
		name: 'postgresql (PGlite)',
		open: async () => {
			const client = new PGlite();
			const db = drizzlePglite(client, { schema: pgSchema });
			await migratePglite(db, { migrationsFolder: join(MIGRATIONS, 'postgres') });
			return { repos: postgresRepos(connectionTo(db)), close: () => client.close() };
		},
	},
	...(process.env.HIO_TEST_POSTGRES_URL ? [{
		name: 'postgresql (server)',
		open: async () => {
			const pool = new Pool({ connectionString: process.env.HIO_TEST_POSTGRES_URL });
			await pool.query('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;');
			const db = drizzlePg(pool, { schema: pgSchema });
			await migratePg(db, { migrationsFolder: join(MIGRATIONS, 'postgres') });
			return { repos: postgresRepos(connectionTo(db)), close: () => pool.end() };
		},
	}] : []),
];

const runtime = (name: string, description = ''): IWorkflowRuntime => ({ name, description, components: [] }) as unknown as IWorkflowRuntime;

describe.each(PROVIDERS)('repositories on $name', ({ open }) => {

	let repos: Repos;
	let close: () => Promise<void>;

	beforeAll(async () => {
		({ repos, close } = await open());
	}, 60_000);

	afterAll(async () => close?.());

	// Each test its own user (and package), so they don't see each other's rows.
	const newUser = async (over: { hasPassword?: boolean; avatarUrl?: string | null } = {}) => {
		const tag = randomUUID().slice(0, 8);
		return repos.users.save(await User.create({ email: `${tag}@example.com`, username: `user ${tag}`, password: 'Secret123', ...over }));
	};
	const newPackage = (name: string, type: 'board' | 'component' = 'board') => repos.packages.save(
		new Package(null, name, `@test/${name}-${randomUUID().slice(0, 8)}`, '1.0.0', 'Ada', 'x'.repeat(2000), type, { name } as never, 'https://registry.example', '1.0.0'),
	);
	const library = async (userId: string, name: string) => {
		const accountPackage = await repos.accountPackages.save(new AccountPackage(null, userId, await newPackage(name), null));
		const link = await repos.links.save(PackageLink.fromAccountPackage(accountPackage));
		return { accountPackage, link };
	};

	it('keeps a user — booleans, a picture, dates — and finds them by email and refresh token', async () => {
		const user = await newUser({ hasPassword: false, avatarUrl: 'https://img.example/ada.png' });
		const found = (await repos.users.findByEmail(user.email))!;
		expect(found.hasPassword).toBe(false);
		expect(found.avatarUrl).toBe('https://img.example/ada.png');
		expect(found.createdAt).toBeInstanceOf(Date);

		const expiresAt = new Date(Date.now() + 60_000);
		found.setRefreshToken('a'.repeat(64), expiresAt);
		await repos.users.update(found);
		const again = (await repos.users.findByRefreshToken('a'.repeat(64)))!;
		expect(again.id).toBe(user.id);
		expect(Math.abs(again.refreshTokenExpiresAt!.getTime() - expiresAt.getTime())).toBeLessThan(1000);
	});

	it('lists a library, searching names whatever their case — and long descriptions fit', async () => {
		const user = await newUser();
		await library(user.id!, 'Esp32-Board');
		await library(user.id!, 'oled');

		const found = await repos.accountPackages.findAllByUser(user.id!, { q: 'esp32' });
		expect(found.map(item => item.pkg.name)).toEqual(['Esp32-Board']);
		expect(found[0].pkg.description).toHaveLength(2000);
		expect(await repos.accountPackages.findAllByUser(user.id!, { type: 'board' })).toHaveLength(2);
	});

	it('removes an account package with its links, in one go', async () => {
		const user = await newUser();
		const { accountPackage, link } = await library(user.id!, 'gone');
		await repos.accountPackages.delete(accountPackage.id!);
		expect(await repos.accountPackages.findById(accountPackage.id!)).toBeNull();
		expect(await repos.links.findById(link.id!)).toBeNull();
	});

	it('keeps workflows with their components, and searches their JSON by name', async () => {
		const user = await newUser();
		const board = await library(user.id!, 'board');
		const sensor = await library(user.id!, 'sensor');

		const now = new Date();
		const saved = await repos.workflows.save(new Workflow(null, user.id!, runtime('Greenhouse Monitor', 'soil and air'), board.link.id!, '1.0.0', [sensor.link], now, now));
		expect(saved.components.map(c => c.accountPackage?.pkg.name)).toEqual(['sensor']);
		expect((saved.data as unknown as { name: string }).name).toBe('Greenhouse Monitor');

		await repos.workflows.save(new Workflow(null, user.id!, runtime('Doorbell'), board.link.id!, '1.0.0', [], now, now));

		const search = await repos.workflows.findPaginatedByUser(user.id!, 'greenhouse', 0, 10);
		expect(search.workflows.map(w => (w.data as unknown as { name: string }).name)).toEqual(['Greenhouse Monitor']);
		expect((await repos.workflows.findPaginatedByUser(user.id!, 'AIR', 0, 10)).workflows).toHaveLength(1);
		expect(await repos.workflows.existsByName(user.id!, 'Doorbell')).toBe(true);
		expect(await repos.workflows.existsByName(user.id!, 'doorbell')).toBe(false);
		expect(await repos.workflows.countByUser(user.id!)).toBe(2);
		expect(await repos.workflows.isPackageInUse(sensor.link.id!)).toBe(true);

		saved.components = [];
		await repos.workflows.update(saved);
		expect((await repos.workflows.findById(saved.id!))!.components).toEqual([]);
		expect(await repos.workflows.isPackageInUse(sensor.link.id!)).toBe(false);
	});

	it('keeps bytes as they are — a collab state, a file — and a file once per content', async () => {
		const user = await newUser();
		const board = await library(user.id!, 'board');
		const now = new Date();
		const workflow = await repos.workflows.save(new Workflow(null, user.id!, runtime('Bytes'), board.link.id!, '1.0.0', [], now, now));

		const state = Uint8Array.from([0, 1, 2, 250, 255]);
		await repos.workflows.saveCollabState(workflow.id!, runtime('Bytes'), state);
		expect(await repos.workflows.findCollabState(workflow.id!)).toEqual(state);

		const data = Buffer.from([137, 80, 78, 71, 0, 255]);
		const file = { workflowId: workflow.id!, name: 'logo.png', mime: 'image/png', size: data.length, sha256: 'f'.repeat(64), data };
		const first = await repos.files.save(file);
		const second = await repos.files.save(file);
		expect(second.id).toBe(first.id);
		expect((await repos.files.findById(workflow.id!, first.id))!.data.equals(data)).toBe(true);
	});

	it('keeps credentials in name order, and drivers and their pair tokens', async () => {
		const user = await newUser();
		await repos.credentials.create({ userId: user.id!, type: 'wifi', name: 'work', data: 'enc-1' });
		const home = await repos.credentials.create({ userId: user.id!, type: 'wifi', name: 'home', data: 'enc-2' });
		const renamed = await repos.credentials.update(home.id, { name: 'attic' });
		expect(renamed.updatedAt).toBeInstanceOf(Date);
		expect((await repos.credentials.findByUser(user.id!)).map(c => c.name)).toEqual(['attic', 'work']);

		const driver = await repos.drivers.save(new Driver(undefined, user.id!, 'laptop', 'ada', 'Laptop', 'b'.repeat(64), new Date()));
		expect((await repos.drivers.findByRefreshToken('b'.repeat(64)))!.id).toBe(driver.id);

		const token = `t-${randomUUID()}`;
		await repos.pairTokens.save(new DriverPairToken(undefined, user.id!, token, new Date(Date.now() - 1000), new Date()));
		expect(await repos.pairTokens.findByPairToken(token)).not.toBeNull();
		expect(await repos.pairTokens.deleteExpired()).toBeGreaterThanOrEqual(1);
		expect(await repos.pairTokens.findByPairToken(token)).toBeNull();
	});

	it('records the default packages offered in one go — once each, however often', async () => {
		const user = await newUser();
		await repos.offers.saveAll(user.id!, ['@henglosio/esp32', '@henglosio/oled']);
		await repos.offers.saveAll(user.id!, ['@henglosio/esp32', '@henglosio/servo']);
		await repos.offers.saveAll(user.id!, []);
		expect((await repos.offers.findNamesByUser(user.id!)).sort()).toEqual(['@henglosio/esp32', '@henglosio/oled', '@henglosio/servo']);
	});

	it('adds a batch of package versions to a library at once — sharing the versions, skipping what\'s there', async () => {
		const tag = randomUUID().slice(0, 8);
		const version = (name: string, type: 'board' | 'component') =>
			new Package(null, name, `@batch-${tag}/${name}`, '2.0.0', 'Ada', 'd', type, { name } as never, 'https://registry.example', '1.0.0');
		const entries = [
			{ pkg: version('esp32', 'board'), token: null },
			{ pkg: version('oled', 'component'), token: 'secret' },
		];

		const ada = await newUser();
		const added = await repos.accountPackages.addAll(ada.id!, entries);
		expect(added.map(item => item.pkg.name).sort()).toEqual(['esp32', 'oled']);
		expect(added.find(item => item.pkg.name === 'oled')!.token).toBe('secret');
		expect(added.every(item => item.userId === ada.id && item.pkg.id)).toBe(true);

		// Again: nothing new — the same installs come back.
		const again = await repos.accountPackages.addAll(ada.id!, entries);
		expect(again.map(item => item.id).sort()).toEqual(added.map(item => item.id).sort());
		expect(await repos.accountPackages.findAllByUser(ada.id!)).toHaveLength(2);

		// Another user: their own installs, of the very same stored versions.
		const bob = await newUser();
		const bobs = await repos.accountPackages.addAll(bob.id!, entries);
		expect(bobs.map(item => item.pkg.id).sort()).toEqual(added.map(item => item.pkg.id).sort());
		expect(bobs.map(item => item.id).sort()).not.toEqual(added.map(item => item.id).sort());
		expect(await repos.packages.findAllByName(`@batch-${tag}/esp32`)).toHaveLength(1);

		expect(await repos.accountPackages.addAll(bob.id!, [])).toEqual([]);
	});

	it('counts the instance, and deletes a user with everything of theirs', async () => {
		const user = await newUser();
		const board = await library(user.id!, 'board');
		const now = new Date();
		await repos.workflows.save(new Workflow(null, user.id!, runtime('Counted'), board.link.id!, '1.0.0', [], now, now));
		await repos.drivers.save(new Driver(undefined, user.id!, 'pc', 'ada', 'PC'));
		await repos.pairTokens.save(new DriverPairToken(undefined, user.id!, `t-${randomUUID()}`, new Date(Date.now() + 60_000), new Date()));
		await repos.credentials.create({ userId: user.id!, type: 'wifi', name: 'home', data: 'enc' });

		const before = await repos.stats.instance();
		expect(before.users).toBeGreaterThanOrEqual(1);
		expect(typeof before.workflows).toBe('number');
		expect(before.platforms['1.0.0']).toBeGreaterThanOrEqual(1);

		await repos.users.delete(user.id!);
		expect(await repos.users.findById(user.id!)).toBeNull();
		expect(await repos.workflows.countByUser(user.id!)).toBe(0);
		expect(await repos.drivers.findAllByUser(user.id!)).toEqual([]);
		expect(await repos.credentials.findByUser(user.id!)).toEqual([]);

		const after = await repos.stats.instance();
		expect(after.users).toBe(before.users - 1);
		expect(after.workflows).toBe(before.workflows - 1);
	});

});

