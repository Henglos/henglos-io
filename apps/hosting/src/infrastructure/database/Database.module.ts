import { Module, Provider, type Type } from '@nestjs/common';
import { SqliteConnection } from './drizzle/sqlite/SqliteConnection';
import { UserSqliteRepo } from './drizzle/sqlite/UserSqliteRepo.impl';
import { WorkflowSqliteRepo } from './drizzle/sqlite/WorkflowSqliteRepo.impl';
import { DriverSqliteRepo } from './drizzle/sqlite/DriverSqliteRepo.impl';
import { PackageSqliteRepo } from './drizzle/sqlite/PackageSqliteRepo.impl';
import { AccountPackageSqliteRepo } from './drizzle/sqlite/AccountPackageSqliteRepo.impl';
import { PackageLinkSqliteRepo } from './drizzle/sqlite/PackageLinkSqliteRepo.impl';
import { DriverPairTokenSqliteRepo } from './drizzle/sqlite/DriverPairTokenSqliteRepo.impl';
import { WorkflowFileSqliteRepo } from './drizzle/sqlite/WorkflowFileSqliteRepo.impl';
import { CredentialSqliteRepo } from './drizzle/sqlite/CredentialSqliteRepo.impl';
import { StatsSqliteRepo } from './drizzle/sqlite/StatsSqliteRepo.impl';
import { DefaultPackageOfferSqliteRepo } from './drizzle/sqlite/DefaultPackageOfferSqliteRepo.impl';
import { PostgresConnection } from './drizzle/postgres/PostgresConnection';
import { UserPostgresRepo } from './drizzle/postgres/UserPostgresRepo.impl';
import { WorkflowPostgresRepo } from './drizzle/postgres/WorkflowPostgresRepo.impl';
import { DriverPostgresRepo } from './drizzle/postgres/DriverPostgresRepo.impl';
import { PackagePostgresRepo } from './drizzle/postgres/PackagePostgresRepo.impl';
import { AccountPackagePostgresRepo } from './drizzle/postgres/AccountPackagePostgresRepo.impl';
import { PackageLinkPostgresRepo } from './drizzle/postgres/PackageLinkPostgresRepo.impl';
import { DriverPairTokenPostgresRepo } from './drizzle/postgres/DriverPairTokenPostgresRepo.impl';
import { WorkflowFilePostgresRepo } from './drizzle/postgres/WorkflowFilePostgresRepo.impl';
import { CredentialPostgresRepo } from './drizzle/postgres/CredentialPostgresRepo.impl';
import { StatsPostgresRepo } from './drizzle/postgres/StatsPostgresRepo.impl';
import { DefaultPackageOfferPostgresRepo } from './drizzle/postgres/DefaultPackageOfferPostgresRepo.impl';

const REPOSITORY_TOKENS = [
	'IUserRepository',
	'IWorkflowRepository',
	'IDriverRepository',
	'IPackageRepository',
	'IAccountPackageRepository',
	'IPackageLinkRepository',
	'IDriverPairTokenRepository',
	'IWorkflowFileRepository',
	'ICredentialRepository',
	'IStatsRepository',
	'IDefaultPackageOfferRepository',
] as const;

type RepositoryToken = typeof REPOSITORY_TOKENS[number];

// Each provider's connection, and its implementation of every repository —
// the same interfaces, so the application can't tell them apart.
const IMPLEMENTATIONS: Record<'sqlite' | 'postgresql', { connection: Type; repositories: Record<RepositoryToken, Type> }> = {
	sqlite: {
		connection: SqliteConnection,
		repositories: {
			IUserRepository: UserSqliteRepo,
			IWorkflowRepository: WorkflowSqliteRepo,
			IDriverRepository: DriverSqliteRepo,
			IPackageRepository: PackageSqliteRepo,
			IAccountPackageRepository: AccountPackageSqliteRepo,
			IPackageLinkRepository: PackageLinkSqliteRepo,
			IDriverPairTokenRepository: DriverPairTokenSqliteRepo,
			IWorkflowFileRepository: WorkflowFileSqliteRepo,
			ICredentialRepository: CredentialSqliteRepo,
			IStatsRepository: StatsSqliteRepo,
			IDefaultPackageOfferRepository: DefaultPackageOfferSqliteRepo,
		},
	},
	postgresql: {
		connection: PostgresConnection,
		repositories: {
			IUserRepository: UserPostgresRepo,
			IWorkflowRepository: WorkflowPostgresRepo,
			IDriverRepository: DriverPostgresRepo,
			IPackageRepository: PackagePostgresRepo,
			IAccountPackageRepository: AccountPackagePostgresRepo,
			IPackageLinkRepository: PackageLinkPostgresRepo,
			IDriverPairTokenRepository: DriverPairTokenPostgresRepo,
			IWorkflowFileRepository: WorkflowFilePostgresRepo,
			ICredentialRepository: CredentialPostgresRepo,
			IStatsRepository: StatsPostgresRepo,
			IDefaultPackageOfferRepository: DefaultPackageOfferPostgresRepo,
		},
	},
};

// The repositories for HIO_DATABASE_PROVIDER (sqlite unset), each provided
// under its interface's name ("IUserRepository"…), so the application never
// names an implementation.
function buildDatabaseProviders(): Provider[] {

	const provider = process.env['HIO_DATABASE_PROVIDER'] === 'postgresql' ? 'postgresql' : 'sqlite';
	const { connection, repositories } = IMPLEMENTATIONS[provider];

	return [
		connection,
		...REPOSITORY_TOKENS.map((token) => ({ provide: token, useClass: repositories[token] })),
	];

}

/** The database and its repositories, by their interface's token (see REPOSITORY_TOKENS). */
@Module({
	providers: buildDatabaseProviders(),
	exports: [...REPOSITORY_TOKENS],
})
export class DatabaseModule {}
