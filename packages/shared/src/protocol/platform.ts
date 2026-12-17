import zod from "zod";

/** The platform's npm package: the board runtime (packages/hio-system), with the sdk inside. */
export const PLATFORM_PACKAGE = "@henglosio/hio-system";

/** GET /platforms — the platform versions available. */
export const ListPlatformsOutSchema = zod.object({
	platforms: zod.array(zod.string()),
});

/** GET /platforms — the platform versions available. */
export type ListPlatformsOut = zod.infer<typeof ListPlatformsOutSchema>;

/**
 * GET /workflows/:id/browser/runtime — what the studio compiles in the browser:
 * the workflow's platform `version`, its runtime's `packages` (compiled to
 * .mpy) and `files` (copied as they are), from its manifest. The files
 * themselves are in GET /workflows/:id/browser/platform (the package, .tgz).
 */
export const BrowserRuntimeOutSchema = zod.object({
	version: zod.string(),
	packages: zod.array(zod.string()),
	files: zod.array(zod.string()),
});

/** GET /workflows/:id/browser/runtime — see BrowserRuntimeOutSchema. */
export type BrowserRuntimeOut = zod.infer<typeof BrowserRuntimeOutSchema>;

/**
 * POST /workflows/:id/browser/record — what Play stores on the board from the
 * browser, no driver: the program's `frames` (buildRecordProgram), what the
 * board needs for it (`install`, as a driver's record task gets it) and the
 * `sources` of its components' modules — every .py of each package, by
 * "name@version" then path in the package — for the browser to compile with
 * mpy-cross in WebAssembly. Bytes as base64.
 */
export const BrowserRecordOutSchema = zod.object({
	frames: zod.array(zod.string()),
	install: zod.object({
		components: zod.array(zod.object({
			name: zod.string(),
			version: zod.string(),
			module: zod.string(),
			actions: zod.array(zod.object({ module: zod.string(), script: zod.string() })),
		})),
		files: zod.array(zod.object({ path: zod.string(), sha256: zod.string(), data: zod.string() })),
		settings: zod.record(zod.string(), zod.number().int()).optional(),
		options: zod.record(zod.string(), zod.union([zod.string(), zod.number(), zod.boolean()])).optional(),
	}),
	sources: zod.record(zod.string(), zod.record(zod.string(), zod.string())),
});

/** POST /workflows/:id/browser/record — see BrowserRecordOutSchema. */
export type BrowserRecordOut = zod.infer<typeof BrowserRecordOutSchema>;
