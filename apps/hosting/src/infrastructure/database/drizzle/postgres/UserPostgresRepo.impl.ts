import type { IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import { PostgresConnection } from './PostgresConnection';
import { User } from '@/domain/entities/User';
import { Email } from '@/domain/value-object/Email';
import { Username } from '@/domain/value-object/Username';
import { Password } from '@/domain/value-object/Password';
import { Injectable } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { accountPackages, driverPairTokens, drivers, packageLinks, users, workflows } from './schema';

/** IUserRepository on PostgreSQL: the `users` table. */
@Injectable()
export class UserPostgresRepo implements IUserRepository {

	constructor(private readonly database: PostgresConnection) {}

	// A row back to a User — the stored password is its hash, kept as it is.
	private toDomain(row: typeof users.$inferSelect): User {
		return new User(
			row.id,
			Email.create(row.email),
			Username.create(row.username),
			new Password(row.password),
			row.createdAt,
			row.updatedAt,
			row.refreshToken ?? null,
			row.refreshTokenExpiresAt ?? null,
			row.hasPassword,
			row.avatarUrl ?? null,
		);
	}

	async save(user: User): Promise<User> {

		const [_user] = await this.database.connection((db) => db.insert(users).values({
			username: user.username.getValue(),
			email: user.email.getValue(),
			password: user.password.getValue(),
			hasPassword: user.hasPassword,
			avatarUrl: user.avatarUrl,
		}).returning());

		return this.toDomain(_user);

	}

	async hasUserRegistered(): Promise<boolean> {

		const [user] = await this.database.connection((db) => db.select({ id: users.id }).from(users).limit(1));
		return !!user;
	}

	async findAllIds(): Promise<string[]> {

		const rows = await this.database.connection((db) => db.select({ id: users.id }).from(users));
		return rows.map((row) => row.id);
	}

	async existsById(id: string): Promise<boolean> {

		const rows = await this.database.connection((db) => db.select({ id: users.id }).from(users).where(eq(users.id, id)));
		return rows.length > 0;

	}

	async findById(id: string): Promise<User | null> {

		const row = await this.database.connection((db) => db.query.users.findFirst({ where: eq(users.id, id) }));
		return row ? this.toDomain(row) : null;

	}

	async findByEmail(email: Email): Promise<User | null> {

		const row = await this.database.connection((db) => db.query.users.findFirst({ where: eq(users.email, email.getValue()) }));
		return row ? this.toDomain(row) : null;

	}

	async findByUsername(username: Username): Promise<User | null> {

		const row = await this.database.connection((db) => db.query.users.findFirst({ where: eq(users.username, username.getValue()) }));
		return row ? this.toDomain(row) : null;

	}

	async findByRefreshToken(hashedToken: string): Promise<User | null> {

		const row = await this.database.connection((db) => db.query.users.findFirst({ where: eq(users.refreshToken, hashedToken) }));
		return row ? this.toDomain(row) : null;

	}

	async update(user: User): Promise<void> {

		await this.database.connection((db) => db.update(users).set({
			username: user.username.getValue(),
			email: user.email.getValue(),
			password: user.password.getValue(),
			hasPassword: user.hasPassword,
			avatarUrl: user.avatarUrl,
			updatedAt: user.updatedAt,
			refreshToken: user.refreshToken,
			refreshTokenExpiresAt: user.refreshTokenExpiresAt,
		}).where(eq(users.id, user.id!)));

	}

	// Everything of theirs goes with it, in one transaction — children first,
	// as the foreign keys want: workflows (their components and files cascade),
	// the links to their account packages, those, their drivers and pairing
	// tokens; credentials cascade.
	async delete(id: string): Promise<void> {

		await this.database.connection((db) => db.transaction(async (tx) => {
			const owned = tx.select({ id: accountPackages.id }).from(accountPackages).where(eq(accountPackages.userId, id));
			await tx.delete(workflows).where(eq(workflows.userId, id));
			await tx.delete(packageLinks).where(inArray(packageLinks.accountPackageId, owned));
			await tx.delete(accountPackages).where(eq(accountPackages.userId, id));
			await tx.delete(driverPairTokens).where(eq(driverPairTokens.userId, id));
			await tx.delete(drivers).where(eq(drivers.userId, id));
			await tx.delete(users).where(eq(users.id, id));
		}));

	}

}
