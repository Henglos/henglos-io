import { Injectable } from "@nestjs/common";
import { IAccountPackageRepository, AccountPackageFilters, VersionedAccountPackage } from "@/domain/repositories/IAccountPackageRepository.repo";
import { AccountPackage } from "@/domain/entities/AccountPackage";
import { SqliteConnection } from './SqliteConnection';
import { and, eq, inArray, isNotNull, like, sql } from 'drizzle-orm';
import { accountPackages, packageLinks, packages, workflowComponents, workflows } from './schema';

/** IAccountPackageRepository on SQLite: the `account_packages` table. */
@Injectable()
export class AccountPackageSqliteRepo implements IAccountPackageRepository {

	constructor(private readonly database: SqliteConnection) {}

	private toDomain(row: typeof accountPackages.$inferSelect): AccountPackage {
		return new AccountPackage(row.id, row.userId, row.name, row.registry, row.type, row.token);
	}

	async save(pkg: AccountPackage): Promise<AccountPackage> {

		const [row] = await this.database.connection((db) => db.insert(accountPackages).values({
			userId: pkg.userId,
			name: pkg.name,
			registry: pkg.registry,
			type: pkg.type,
			token: pkg.token,
		}).returning());

		return this.toDomain(row);

	}

	// One transaction: the names the user doesn't have yet go in, one batch insert.
	async addAll(userId: string, entries: AccountPackage[]): Promise<AccountPackage[]> {

		if (entries.length === 0) return [];
		const names = [...new Set(entries.map((entry) => entry.name))];

		const rows = await this.database.connection((db) => db.transaction((tx) => {

			const had = new Set(tx.select({ name: accountPackages.name }).from(accountPackages)
				.where(and(eq(accountPackages.userId, userId), inArray(accountPackages.name, names)))
				.all().map((row) => row.name));

			const fresh = names.filter((name) => !had.has(name)).map((name) => entries.find((entry) => entry.name === name)!);
			if (fresh.length > 0) {
				tx.insert(accountPackages).values(fresh.map((entry) => ({
					userId,
					name: entry.name,
					registry: entry.registry,
					type: entry.type,
					token: entry.token,
				}))).run();
			}

			return tx.select().from(accountPackages)
				.where(and(eq(accountPackages.userId, userId), inArray(accountPackages.name, names)))
				.all();

		}));

		return rows.map((row) => this.toDomain(row));

	}

	async findById(id: string): Promise<AccountPackage | null> {

		const [row] = await this.database.connection((db) => db.select().from(accountPackages).where(eq(accountPackages.id, id)).limit(1));
		return row ? this.toDomain(row) : null;

	}

	async findByUserName(userId: string, name: string): Promise<AccountPackage | null> {

		const [row] = await this.database.connection((db) => db.select().from(accountPackages)
			.where(and(eq(accountPackages.userId, userId), eq(accountPackages.name, name)))
			.limit(1));
		return row ? this.toDomain(row) : null;

	}

	async findAllByUser(userId: string, filters?: AccountPackageFilters): Promise<AccountPackage[]> {

		const rows = await this.database.connection((db) => db.select().from(accountPackages)
			.where(and(
				eq(accountPackages.userId, userId),
				filters?.q ? like(accountPackages.name, `%${filters.q}%`) : undefined,
				filters?.type ? eq(accountPackages.type, filters.type) : undefined,
			)));

		return rows.map((row) => this.toDomain(row));

	}

	// A workflow points at a package through a package link: its board_id, or a
	// workflow_components row — every link of this account package counts.
	async findBoardWorkflowIds(id: string): Promise<string[]> {

		const rows = await this.database.connection((db) => {
			const links = db.select({ id: packageLinks.id }).from(packageLinks).where(eq(packageLinks.accountPackageId, id));
			return db.select({ id: workflows.id }).from(workflows).where(inArray(workflows.boardId, links));
		});

		return rows.map(row => row.id);

	}

	async isUsedAsComponent(id: string): Promise<boolean> {

		const rows = await this.database.connection((db) => {
			const links = db.select({ id: packageLinks.id }).from(packageLinks).where(eq(packageLinks.accountPackageId, id));
			return db.select({ one: sql`1` }).from(workflowComponents).where(inArray(workflowComponents.packageLinkId, links)).limit(1);
		});

		return rows.length > 0;

	}

	// Its links go first — the account package can't be removed while a row
	// references it. Links a removed workflow left behind are what's there.
	async delete(id: string): Promise<void> {

		await this.database.connection(async (db) => db.transaction((tx) => {
			tx.delete(packageLinks).where(eq(packageLinks.accountPackageId, id)).run();
			tx.delete(accountPackages).where(eq(accountPackages.id, id)).run();
		}));

	}

	async findVersioned(): Promise<VersionedAccountPackage[]> {

		return this.database.connection((db) => db
			.select({ id: accountPackages.id, userId: accountPackages.userId, name: accountPackages.name, version: packages.version })
			.from(accountPackages)
			.innerJoin(packages, eq(accountPackages.packageId, packages.id))
			.where(isNotNull(accountPackages.packageId)));

	}

	async merge(survivorId: string, duplicateIds: string[]): Promise<void> {

		await this.database.connection(async (db) => db.transaction((tx) => {
			if (duplicateIds.length > 0) {
				tx.update(packageLinks).set({ accountPackageId: survivorId }).where(inArray(packageLinks.accountPackageId, duplicateIds)).run();
				tx.delete(accountPackages).where(inArray(accountPackages.id, duplicateIds)).run();
			}
			tx.update(accountPackages).set({ packageId: null }).where(eq(accountPackages.id, survivorId)).run();
		}));

	}
}
