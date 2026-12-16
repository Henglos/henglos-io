import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { IDefaultPackageOfferRepository } from '@/domain/repositories/IDefaultPackageOfferRepository.repo';
import { PostgresConnection } from './PostgresConnection';
import { defaultPackageOffers } from './schema';

/** IDefaultPackageOfferRepository on PostgreSQL: the `default_package_offers` table. */
@Injectable()
export class DefaultPackageOfferPostgresRepo implements IDefaultPackageOfferRepository {

	constructor(private readonly database: PostgresConnection) {}

	async findNamesByUser(userId: string): Promise<string[]> {

		const rows = await this.database.connection((db) => db
			.select({ name: defaultPackageOffers.name })
			.from(defaultPackageOffers)
			.where(eq(defaultPackageOffers.userId, userId)));
		return rows.map((row) => row.name);

	}

	async saveAll(userId: string, names: string[]): Promise<void> {

		if (names.length === 0) return;

		await this.database.connection((db) => db
			.insert(defaultPackageOffers)
			.values(names.map((name) => ({ userId, name })))
			.onConflictDoNothing());

	}

}
