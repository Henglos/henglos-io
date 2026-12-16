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
