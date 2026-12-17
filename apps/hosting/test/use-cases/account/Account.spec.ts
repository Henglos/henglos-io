// @henglosio/shared's CJS build pulls uuid (ESM-only), which jest can't load — see actionResponse.spec.ts.
jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { count, eq } from 'drizzle-orm';

import * as schema from '@/infrastructure/database/drizzle/sqlite/schema';
import { UserSqliteRepo } from '@/infrastructure/database/drizzle/sqlite/UserSqliteRepo.impl';
import type { SqliteConnection } from '@/infrastructure/database/drizzle/sqlite/SqliteConnection';
import { ChangePasswordUseCase } from '@/application/use-cases/account/ChangePassword.use-case';
import { DeleteAccountUseCase } from '@/application/use-cases/account/DeleteAccount.use-case';
import { DELETE_ACCOUNT_PHRASE } from '@henglosio/shared';
import { AccountDeleteNotConfirmed, IdentityDeleteFailed, PasswordNotSet, WrongCurrentPassword } from '@/application/errors/use-cases/Auth.error';
import { User } from '@/domain/entities/User';
import { Password } from '@/domain/value-object/Password';

// The real connection pulls in p-retry (ESM only) — the repo gets a stand-in here.
jest.mock('@/infrastructure/database/drizzle/sqlite/SqliteConnection', () => ({ SqliteConnection: class {} }));

const PASSWORD = 'Secret123';

const userWith = (hasPassword: boolean) =>
	User.create({ email: 'ada@example.com', username: 'ada', password: PASSWORD, hasPassword }).then(user => {
		(user as { id: string | undefined }).id = 'u1';
		return user;
	});

const repoOf = (user: User | null) => ({
	findById: jest.fn().mockResolvedValue(user),
	update: jest.fn(),
	delete: jest.fn(),
});

describe('ChangePasswordUseCase', () => {

	it('changes it when the current one is right', async () => {
		const user = await userWith(true);
		const repo = repoOf(user);
		await new ChangePasswordUseCase(repo as never).execute('u1', PASSWORD, 'NewSecret456');
		expect(repo.update).toHaveBeenCalledWith(user);
		expect(await Password.verify('NewSecret456', user.password)).toBe(true);
	});

	it('refuses a wrong current password', async () => {
		const repo = repoOf(await userWith(true));
		await expect(new ChangePasswordUseCase(repo as never).execute('u1', 'Wrong1234', 'NewSecret456'))
			.rejects.toMatchObject({ id: new WrongCurrentPassword().id });
		expect(repo.update).not.toHaveBeenCalled();
	});

	it('has nothing to change for an account made through a provider', async () => {
		const repo = repoOf(await userWith(false));
		await expect(new ChangePasswordUseCase(repo as never).execute('u1', PASSWORD, 'NewSecret456'))
			.rejects.toMatchObject({ id: new PasswordNotSet().id });
	});

});

describe('DeleteAccountUseCase', () => {

	const identities = () => ({ deleteByEmail: jest.fn().mockResolvedValue(undefined) });

	it.each([true, false])('deletes with the phrase typed, whether or not it has a password (%s) — at the provider first', async (hasPassword) => {
		const repo = repoOf(await userWith(hasPassword));
		const provider = identities();
		await new DeleteAccountUseCase(repo as never, provider).execute('u1', ` ${DELETE_ACCOUNT_PHRASE} `);
		expect(provider.deleteByEmail).toHaveBeenCalledWith('ada@example.com');
		expect(repo.delete).toHaveBeenCalledWith('u1');
		expect(provider.deleteByEmail.mock.invocationCallOrder[0]).toBeLessThan(repo.delete.mock.invocationCallOrder[0]);
	});

	it('refuses anything else — the password and the email too', async () => {
		const repo = repoOf(await userWith(true));
		const provider = identities();
		const use = new DeleteAccountUseCase(repo as never, provider);
		for (const typed of [PASSWORD, 'ada@example.com', 'sudo account', DELETE_ACCOUNT_PHRASE.toUpperCase(), '']) {
			await expect(use.execute('u1', typed)).rejects.toMatchObject({ id: new AccountDeleteNotConfirmed().id });
		}
		expect(provider.deleteByEmail).not.toHaveBeenCalled();
		expect(repo.delete).not.toHaveBeenCalled();
	});

	it('the provider failing keeps the account — to try again', async () => {
		const repo = repoOf(await userWith(false));
		const provider = { deleteByEmail: jest.fn().mockRejectedValue(new IdentityDeleteFailed()) };
		await expect(new DeleteAccountUseCase(repo as never, provider).execute('u1', DELETE_ACCOUNT_PHRASE))
			.rejects.toMatchObject({ id: 'identity_delete_failed' });
		expect(repo.delete).not.toHaveBeenCalled();
	});

});

describe('UserSqliteRepo.delete', () => {

	let dir: string;
	let sqlite: Database.Database;
	let db: ReturnType<typeof drizzle<typeof schema>>;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'hio-account-'));
		sqlite = new Database(join(dir, 'db.sqlite'));
		sqlite.pragma('foreign_keys = ON');
		db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder: join(__dirname, '../../../drizzle/migrations') });
	});

	afterEach(() => {
		sqlite.close();
		rmSync(dir, { recursive: true, force: true });
	});

	// A user with one of everything: library, a workflow using it, a driver, a pair token, a credential.
	const seed = (id: string) => {
		db.insert(schema.users).values({ id, username: id, email: `${id}@example.com`, password: 'hash' }).run();
		db.insert(schema.accountPackages).values({ id: `${id}-ap`, userId: id, packageId: 'pkg' }).run();
		db.insert(schema.packageLinks).values({ id: `${id}-link`, accountPackageId: `${id}-ap`, origin: 'user' }).run();
		db.insert(schema.workflows).values({ id: `${id}-wf`, userId: id, data: {}, boardId: `${id}-link`, platform: '1.0.0' }).run();
		db.insert(schema.workflowComponents).values({ workflowId: `${id}-wf`, packageLinkId: `${id}-link` }).run();
		db.insert(schema.drivers).values({ userId: id, name: 'laptop' }).run();
		db.insert(schema.driverPairTokens).values({ userId: id, token: `${id}-token` }).run();
		db.insert(schema.credentials).values({ userId: id, type: 'wifi', name: 'home', data: 'x' }).run();
	};

	const rowsOf = (userId: string) => ({
		users: db.select({ n: count() }).from(schema.users).where(eq(schema.users.id, userId)).get()!.n,
		library: db.select({ n: count() }).from(schema.accountPackages).where(eq(schema.accountPackages.userId, userId)).get()!.n,
		links: db.select({ n: count() }).from(schema.packageLinks).where(eq(schema.packageLinks.accountPackageId, `${userId}-ap`)).get()!.n,
		workflows: db.select({ n: count() }).from(schema.workflows).where(eq(schema.workflows.userId, userId)).get()!.n,
		components: db.select({ n: count() }).from(schema.workflowComponents).where(eq(schema.workflowComponents.workflowId, `${userId}-wf`)).get()!.n,
		drivers: db.select({ n: count() }).from(schema.drivers).where(eq(schema.drivers.userId, userId)).get()!.n,
		pairTokens: db.select({ n: count() }).from(schema.driverPairTokens).where(eq(schema.driverPairTokens.userId, userId)).get()!.n,
		credentials: db.select({ n: count() }).from(schema.credentials).where(eq(schema.credentials.userId, userId)).get()!.n,
	});

	it('takes everything of theirs with it, and nobody else\'s', async () => {

		db.insert(schema.packages).values({ id: 'pkg', name: 'b', spec: 'b', version: '1.0.0', type: 'board', schema: {}, registry: 'r', platform: '1.0.0' }).run();
		seed('ada');
		seed('bob');

		const connection = { connection: (callback: (d: typeof db) => unknown) => Promise.resolve(callback(db)) } as unknown as SqliteConnection;
		await new UserSqliteRepo(connection).delete('ada');

		expect(Object.values(rowsOf('ada')).every(n => n === 0)).toBe(true);
		expect(Object.values(rowsOf('bob')).every(n => n === 1)).toBe(true);
		expect(db.select({ n: count() }).from(schema.packages).get()!.n).toBe(1);

	});

	it('reads has_password back â€” true by default, false when made so', async () => {

		const connection = { connection: (callback: (d: typeof db) => unknown) => Promise.resolve(callback(db)) } as unknown as SqliteConnection;
		const repo = new UserSqliteRepo(connection);
		const viaProvider = await repo.save(await User.create({ email: 'c@example.com', username: 'carol', password: PASSWORD, hasPassword: false }));
		const local = await repo.save(await User.create({ email: 'd@example.com', username: 'dave', password: PASSWORD }));

		expect((await repo.findById(viaProvider.id!))!.hasPassword).toBe(false);
		expect((await repo.findById(local.id!))!.hasPassword).toBe(true);

	});

});
