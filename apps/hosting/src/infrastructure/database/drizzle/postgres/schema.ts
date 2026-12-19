import { relations } from 'drizzle-orm';
import { pgTable, varchar, text, integer, boolean, jsonb, timestamp, primaryKey, unique, customType } from 'drizzle-orm/pg-core';

// The hosting's PostgreSQL schema (Drizzle) — the same tables, columns and
// TypeScript names as the SQLite one (../sqlite/schema.ts), so both sets of
// repositories read alike. A change goes in both, each with its migration:
// `pnpm db:generate --name <what>` with HIO_DATABASE_PROVIDER=postgresql
// writes drizzle/postgres; with sqlite, drizzle/migrations.

// Lengths: Postgres enforces varchar(n), SQLite doesn't — so free-form text
// from outside (a package's author and description, a picture's URL) is `text`
// here, never refused for its length.

// Row Level Security is on for every table (.enableRLS()), with no policy:
// on Supabase — and any Postgres with a data API in front (PostgREST) — the
// anon and authenticated roles can't read or write a row. The hosting connects
// as the tables' owner, which RLS doesn't apply to, so it works as before.

// Bytes (a Buffer) — Drizzle's pg-core has no bytea column of its own.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
	dataType: () => 'bytea',
	fromDriver: (value) => Buffer.from(value),
});

// A point in time, as a Date, with its time zone.
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

// The user accounts. `password` is its argon2id hash; `refresh_token` the
// SHA-256 of the current session's refresh token. `has_password` is false for
// an account made through a provider (Clerk): its password is random, unknown.
// `avatar_url`, the provider's picture of them (Google's, GitHub's…), kept
// fresh at each sign-in through it; null without one.
// Deleting one deletes everything of theirs (UserSqliteRepo.delete, UserPostgresRepo.delete).
export const users = pgTable('users', {
	id: varchar('id', { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
	username: varchar('username', { length: 30 }).notNull().unique(),
	email: varchar('email', { length: 254 }).notNull().unique(),
	password: varchar('password', { length: 255 }).notNull(),
	hasPassword: boolean('has_password').notNull().default(true),
	avatarUrl: text('avatar_url'),

	refreshToken: varchar('refresh_token', { length: 64 }).unique(),
	refreshTokenExpiresAt: at('refresh_token_expires_at'),

	createdAt: at('created_at').notNull().$defaultFn(() => new Date()),
	updatedAt: at('updated_at').notNull().$defaultFn(() => new Date()),
}).enableRLS();

export const usersRelations = relations(users, ({ many }) => ({
	accountPackages: many(accountPackages),
	workflows: many(workflows),
	drivers: many(drivers),
}));


// A cache of the package versions read from registries — once per
// spec@version, shared by every user; filled when a workflow uses a version
// (PackageVersionsService), never kept by hand. `schema` is its board or
// component schema; `platform`, the platform versions it works with.
export const packages = pgTable('packages', {
	id: varchar('id', { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
	name: varchar('name', { length: 214 }).notNull(),
	spec: varchar('spec', { length: 214 }).notNull(),
	version: varchar('version', { length: 256 }).notNull(),
	author: text('author').notNull().default(''),
	description: text('description').notNull().default(''),
	type: varchar('type', { length: 16, enum: ['board', 'component'] }).notNull(),
	schema: jsonb('schema').notNull(),
	registry: varchar('registry', { length: 512 }).notNull(),
	platform: varchar('platform', { length: 32 }).notNull(),
}, (table) => [
	unique('packages_spec_version_unique').on(table.spec, table.version),
]).enableRLS();

export const packagesRelations = relations(packages, ({ many }) => ({
	accountPackages: many(accountPackages),
	packageLinks: many(packageLinks),
}));

// The users' libraries: the packages each one added, by npm name — each
// workflow picks its versions. With the registry it's read from, and its token
// for a private package.
//
// package_id: the version a library entry stood for before libraries kept
// names — read once by ConvertVersionedLibrary, null after.
export const accountPackages = pgTable('account_packages', {
	id: varchar('id', { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
	userId: varchar('user_id', { length: 36 }).notNull().references(() => users.id),
	name: varchar('name', { length: 214 }).notNull().default(''),
	registry: varchar('registry', { length: 512 }).notNull().default(''),
	type: varchar('type', { length: 16, enum: ['board', 'component'] }).notNull().default('component'),
	token: varchar('token', { length: 512 }),
	packageId: varchar('package_id', { length: 36 }).references(() => packages.id),
}, (table) => [
	unique('account_packages_user_package_unique').on(table.userId, table.packageId),
]).enableRLS();

// The default packages (config/default-packages.json) each user was already
// offered, by name — installed then, or found in the library. A package added
// to that list later is installed on the next start; one the user removed
// stays removed.
export const defaultPackageOffers = pgTable('default_package_offers', {
	userId: varchar('user_id', { length: 36 }).notNull().references(() => users.id, { onDelete: 'cascade' }),
	name: varchar('name', { length: 214 }).notNull(),
	offeredAt: at('offered_at').notNull().$defaultFn(() => new Date()),
}, (table) => [
	primaryKey({ columns: [table.userId, table.name] }),
]).enableRLS();

export const accountPackagesRelations = relations(accountPackages, ({ one, many }) => ({
	user: one(users, { fields: [accountPackages.userId], references: [users.id] }),
	package: one(packages, { fields: [accountPackages.packageId], references: [packages.id] }),
	packageLinks: many(packageLinks),
}));

// What a workflow points at for its board and its components: an account
// package (`user`) or a package (`native`). Both null: detached — its package
// was removed (DeletePackage).
export const packageLinks = pgTable('package_links', {
	id: varchar('id', { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
	packageId: varchar('package_id', { length: 36 }).references(() => packages.id),
	accountPackageId: varchar('account_package_id', { length: 36 }).references(() => accountPackages.id),
	origin: varchar('origin', { length: 16, enum: ['user', 'native'] }).notNull(),
}).enableRLS();

export const packageLinksRelations = relations(packageLinks, ({ one, many }) => ({
	package: one(packages, { fields: [packageLinks.packageId], references: [packages.id] }),
	accountPackage: one(accountPackages, { fields: [packageLinks.accountPackageId], references: [accountPackages.id] }),
	workflowComponents: many(workflowComponents),
}));

// The workflows. `data` is the workflow itself (@henglosio/workflow's model,
// as JSON); `board_id`, the package link of its board.
export const workflows = pgTable('workflows', {
	id: varchar('id', { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
	userId: varchar('user_id', { length: 36 }).notNull().references(() => users.id),
	data: jsonb('data').notNull(),
	// Yjs state of the collaborative doc (see WorkflowCollabService). `data` stays the
	// source of truth — this only keeps Yjs history so reconnecting clients merge cleanly.
	collabState: bytea('collab_state'),

	boardId: varchar('board_id', { length: 36 }).notNull(),
	platform: varchar('platform', { length: 32 }).notNull(),

	createdAt: at('created_at').notNull().$defaultFn(() => new Date()),
	updatedAt: at('updated_at').notNull().$defaultFn(() => new Date()),
}).enableRLS();

export const workflowsRelations = relations(workflows, ({ one, many }) => ({
	user: one(users, { fields: [workflows.userId], references: [users.id] }),
	workflowComponents: many(workflowComponents),
	files: many(workflowFiles),
}));

// The explicit join table of the many-to-many Workflow <-> PackageLink: a
// workflow's components (Prisma used to make it implicitly).
export const workflowComponents = pgTable('workflow_components', {
	workflowId: varchar('workflow_id', { length: 36 }).notNull().references(() => workflows.id, { onDelete: 'cascade' }),
	packageLinkId: varchar('package_link_id', { length: 36 }).notNull().references(() => packageLinks.id),
}, (table) => [
	primaryKey({ columns: [table.workflowId, table.packageLinkId] }),
]).enableRLS();

export const workflowComponentsRelations = relations(workflowComponents, ({ one }) => ({
	workflow: one(workflows, { fields: [workflowComponents.workflowId], references: [workflows.id] }),
	packageLink: one(packageLinks, { fields: [workflowComponents.packageLinkId], references: [packageLinks.id] }),
}));

// Files attached to a workflow's configs (`type: file`) — a bitmap for a
// display... Small (WORKFLOW_FILE_MAX_BYTES), so kept in the database; they
// reach the board with the components when a session starts.
export const workflowFiles = pgTable('workflow_files', {
	id: varchar('id', { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
	workflowId: varchar('workflow_id', { length: 36 }).notNull().references(() => workflows.id, { onDelete: 'cascade' }),
	name: varchar('name', { length: 255 }).notNull(),
	mime: varchar('mime', { length: 127 }).notNull(),
	size: integer('size').notNull(),
	sha256: varchar('sha256', { length: 64 }).notNull(),
	data: bytea('data').notNull(),
	createdAt: at('created_at').notNull().$defaultFn(() => new Date()),
}).enableRLS();

export const workflowFilesRelations = relations(workflowFiles, ({ one }) => ({
	workflow: one(workflows, { fields: [workflowFiles.workflowId], references: [workflows.id] }),
}));

// A user's credentials (n8n-style) — `data` is every field, as JSON,
// encrypted (SecretBox): the hosting reads it only to put it on a board or
// show the non-secret fields back.
export const credentials = pgTable('credentials', {
	id: varchar('id', { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
	userId: varchar('user_id', { length: 36 }).notNull().references(() => users.id, { onDelete: 'cascade' }),
	type: varchar('type', { length: 64 }).notNull(),
	name: varchar('name', { length: 100 }).notNull(),
	data: text('data').notNull(),
	createdAt: at('created_at').notNull().$defaultFn(() => new Date()),
	updatedAt: at('updated_at').notNull().$defaultFn(() => new Date()),
}).enableRLS();

export const credentialsRelations = relations(credentials, ({ one }) => ({
	user: one(users, { fields: [credentials.userId], references: [users.id] }),
}));

// The pair tokens waiting for a driver to use them — 15 minutes each.
export const driverPairTokens = pgTable('driver_pair_token', {
	id: varchar('id', { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
	userId: varchar('user_id', { length: 36 }).notNull().references(() => users.id),
	token: varchar('pair_token', { length: 64 }),
	expiresAt: at('expires_at').notNull().$defaultFn(() => new Date(Date.now() + 15 * 60 * 1000)),
	createdAt: at('created_at').notNull().$defaultFn(() => new Date()),
}).enableRLS();


// The drivers paired with the accounts: one machine (and OS user) each.
// `refresh_token` is the SHA-256 of its refresh token.
export const drivers = pgTable('drivers', {
	id: varchar('id', { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
	userId: varchar('user_id', { length: 36 }).notNull().references(() => users.id),
	
	refreshToken: varchar('refresh_token', { length: 64 }).unique(),
	refreshTokenExpiresAt: at('refresh_token_expires_at'),

	deviceName: varchar('device_name', { length: 255 }),
	deviceUser: varchar('device_user', { length: 255 }),

	name: varchar('name', { length: 100 }).notNull(),
}).enableRLS();

export const driversRelations = relations(drivers, ({ one }) => ({
	user: one(users, { fields: [drivers.userId], references: [users.id] }),
}));

// The tables and their relations, together. (PostgresConnection builds the
// Drizzle database from this whole module, so it has every one of them.)
export const schema = {
	users,
	usersRelations,
	packages,
	packagesRelations,
	accountPackages,
	accountPackagesRelations,
	packageLinks,
	packageLinksRelations,
	workflows,
	workflowsRelations,
	workflowComponents,
	workflowComponentsRelations,
	workflowFiles,
	workflowFilesRelations,
	drivers,
	driverPairTokens,
	driversRelations,
};
