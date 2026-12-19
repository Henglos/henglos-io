import zod from "zod";

/** POST /packages — the package to add to the library: its npm name, registry and token. */
export const AddPackageInSchema = zod.object({
	// The package's npm name — a version after it (name@1.2.0) is ignored: the
	// library keeps names, each workflow picks its versions.
	name: zod.string().min(1),
	registry: zod.string().optional(),
	token: zod.string().optional(),
});

/** GET /packages/:id/versions — `platform`: the hio-system version to pick one for. */
export const ListPackageVersionsQuerySchema = zod.object({
	platform: zod.string().optional(),
});

/** GET /packages/:id/versions — every version its registry has, newest first. */
export const ListPackageVersionsOutSchema = zod.object({
	versions: zod.array(zod.string()),
	// The dist-tag "latest".
	latest: zod.string().nullable(),
	// The newest that works with the platform asked for (`latest` without one); null: none does.
	recommended: zod.string().nullable(),
});

// A package as the registry knows it — looked up by name, before (or after)
// it's in the account: every published version, newest first.
export const RegistryPackageQuerySchema = zod.object({
	name: zod.string().min(1),
	registry: zod.string().optional(),
	token: zod.string().optional(),
});

/** GET /packages/registry — a package on its registry: its versions, newest first. */
export const RegistryPackageOutSchema = zod.object({
	name: zod.string(),
	description: zod.string(),
	// The dist-tag "latest" — what installing without a version picks.
	latest: zod.string().nullable(),
	// Already in the library.
	inLibrary: zod.boolean(),
	versions: zod.array(zod.object({
		version: zod.string(),
		publishedAt: zod.string().nullable(),
		deprecated: zod.string().nullable(),
	})),
});

/** GET /packages — search the library by name and/or kind. */
export const ListPackagesQuerySchema = zod.object({
	q: zod.string().optional(),
	type: zod.enum(["board", "component"]).optional(),
});

/** POST /packages — the library entry's id. */
export const AddPackageOutSchema = zod.object({
	id: zod.string(),
});

/** GET /packages/:id/schema — `version`: which one (the latest when not given). */
export const GetPackageSchemaQuerySchema = zod.object({
	version: zod.string().optional(),
});

/** GET /packages/:id/schema — a version's board or component schema. */
export const GetPackageSchemaOutSchema = zod.object({
	id: zod.string(),
	type: zod.enum(["board", "component"]),
	schema: zod.unknown(),
});

/** A package of the library — by name; each workflow picks its version. */
export const PackageListItemSchema = zod.object({
	// The library entry's id (workflows' packageId).
	id: zod.string(),
	// Its display name (the newest known version's manifest).
	name: zod.string(),
	// Its npm name.
	packageName: zod.string(),
	author: zod.string(),
	description: zod.string(),
	type: zod.enum(["board", "component"]),
	// The newest version known to the hosting (null: none read yet).
	latest: zod.string().nullable(),
});

/** GET /packages — the library. */
export const ListPackagesOutSchema = zod.object({
	packages: zod.array(PackageListItemSchema),
});

// A board removed from the library while workflows ran on it: they're left
// without a board (`detached`) until one is picked.
export const DeletePackageOutSchema = zod.object({
	status: zod.literal("ok"),
	detached: zod.array(zod.object({ workflowId: zod.string(), name: zod.string() })),
});

/** GET /packages — search the library by name and/or kind. */
export type ListPackagesQuery = zod.infer<typeof ListPackagesQuerySchema>;
/** POST /packages — the package to install: its npm spec, registry and token. */
export type AddPackageIn = zod.infer<typeof AddPackageInSchema>;
/** POST /packages — the install's id. */
export type AddPackageOut = zod.infer<typeof AddPackageOutSchema>;
/** GET /packages/:id/versions — every version its registry has. */
export type ListPackageVersionsOut = zod.infer<
	typeof ListPackageVersionsOutSchema
>;
// A package as the registry knows it — looked up by name, before (or after)
// it's in the account: every published version, newest first.
export type RegistryPackageQuery = zod.infer<typeof RegistryPackageQuerySchema>;
/** GET /packages/registry — a package on its registry: its versions, newest first. */
export type RegistryPackageOut = zod.infer<typeof RegistryPackageOutSchema>;
/** GET /packages/:id — a package of the library. */
export type GetPackageOut = PackageListItem;
/** GET /packages/:id/versions — `platform`: the hio-system version to pick one for. */
export type ListPackageVersionsQuery = zod.infer<typeof ListPackageVersionsQuerySchema>;
/** GET /packages/:id/schema — `version`: which one. */
export type GetPackageSchemaQuery = zod.infer<typeof GetPackageSchemaQuerySchema>;
/** GET /packages/:id/schema — a version's board or component schema. */
export type GetPackageSchemaOut = zod.infer<typeof GetPackageSchemaOutSchema>;
/** A package of the library — by name. */
export type PackageListItem = zod.infer<typeof PackageListItemSchema>;
/** GET /packages — the library. */
export type ListPackagesOut = zod.infer<typeof ListPackagesOutSchema>;
// A board removed from the library while workflows ran on it: they're left
// without a board (`detached`) until one is picked.
export type DeletePackageOut = zod.infer<typeof DeletePackageOutSchema>;
