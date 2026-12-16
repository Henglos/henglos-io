import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import CircuitBreaker from 'opossum';
import pRetry from 'p-retry';
import { ServiceUnavailable } from '@/application/errors/Services.error';
import { BaseError } from '@/application/errors/BaseError';
import type { Env } from '@/config/env.schema';
import * as schema from './schema';

/**
 * The Drizzle database, typed with the schema — what a repository's queries
 * run on. Any Postgres driver's: node-postgres here, PGlite in the tests.
 */
export type PgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * The PostgreSQL database (HIO_DATABASE_URL, `postgres://user:password@host:5432/db`
 * — `?sslmode=require` and the like work), a pool of connections opened when
 * the hosting starts. Every query goes through {@link connection}, behind a
 * circuit breaker, as SqliteConnection's: a database that keeps failing (or
 * answers slower than 5 s) is reported as ServiceUnavailable instead of
 * piling requests up on it.
 */
@Injectable()
export class PostgresConnection implements OnModuleInit, OnModuleDestroy {

	private pool!: Pool;
	private db!: PgDb;
	private readonly breaker: CircuitBreaker;

	constructor(private readonly config: ConfigService<Env, true>) {

		this.breaker = new CircuitBreaker(async (action: () => Promise<unknown>) => await action(), {
			timeout: 5000,
			errorThresholdPercentage: 50,
			resetTimeout: 10000,
		});

	}

	async onModuleInit() {

		await pRetry(
			async () => {

				const pool = new Pool({ connectionString: this.config.get('HIO_DATABASE_URL', { infer: true }) });
				try {
					// Reached now, not at the first request — a wrong URL fails the start.
					(await pool.connect()).release();
				} catch (error) {
					await pool.end().catch(() => {});
					throw error;
				}

				this.pool = pool;
				this.db = drizzle(pool, { schema });

			},
			{
				retries: 5,
				factor: 2,
				maxTimeout: 5000,
			},
		).catch((error) => {
			console.error(`PostgreSQL unreachable at HIO_DATABASE_URL: ${error instanceof Error ? error.message : error}`);
			throw new ServiceUnavailable();
		});

	}

	async onModuleDestroy() {

		await this.pool?.end().catch(() => {});

	}

	/**
	 * Runs a query on the database: `connection(db => db.select()…)`.
	 *
	 * @returns What the callback returns.
	 * @throws The callback's own BaseError as it is; ServiceUnavailable for
	 *   anything else (a database error, a timeout, the breaker open).
	 */
	async connection<T>(callback: (db: PgDb) => T | Promise<T>): Promise<T> {

		return await this.breaker.fire(() => Promise.resolve(callback(this.db))).catch((err) => {

			if (err instanceof BaseError) throw err;

			console.log(err);
			throw new ServiceUnavailable();

		}) as T;

	}

}
