import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

// The schema and the migrations of HIO_DATABASE_PROVIDER (sqlite unset): each
// provider keeps its own — drizzle/migrations for SQLite, drizzle/postgres for
// PostgreSQL. `db:generate` after a schema change, once with each.
const postgres = process.env.HIO_DATABASE_PROVIDER === 'postgresql';

export default postgres
	? defineConfig({
		dialect: 'postgresql',
		schema: './src/infrastructure/database/drizzle/postgres/schema.ts',
		out: './drizzle/postgres',
		dbCredentials: { url: process.env.HIO_DATABASE_URL! },
	})
	: defineConfig({
		dialect: 'sqlite',
		schema: './src/infrastructure/database/drizzle/sqlite/schema.ts',
		out: './drizzle/migrations',
		dbCredentials: { url: process.env.HIO_DATABASE_URL!.replace(/^file:/, '') },
	});
