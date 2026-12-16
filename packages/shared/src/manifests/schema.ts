import zod from "zod";
import { BoardBrowserSchema, BoardOptionSchema } from "@henglosio/workflow";

// ── Platform manifest ─────────────────────────────────────────────────────────

// A limit a workflow may override — `key` is what the runtime reads with
// setting("KEY", default) from /hio_settings.json, which the driver writes
// before a session (no build). `file` is from platforms that compiled the
// limits in (before hio-system 1.3.0) and is ignored. Protocol limits are read
// by the host too — @henglosio/workflow's protocolLimits — so both sides of
// the link always agree.
export const PlatformSettingSchema = zod.object({
	key: zod.string().regex(/^[A-Z][A-Z0-9_]*$/),
	displayName: zod.string().min(1),
	description: zod.string(),
	group: zod.string().optional(),
	file: zod.string().optional(),
	type: zod.literal("integer"),
	default: zod.number().int(),
	min: zod.number().int(),
	max: zod.number().int(),
	unit: zod.string().optional(),
}).refine(setting => setting.min <= setting.default && setting.default <= setting.max, "default must be within [min, max]");

// A limit a workflow may override — `key` is what the runtime reads with
// setting("KEY", default) from /hio_settings.json, which the driver writes
// before a session (no build). `file` is from platforms that compiled the
// limits in (before hio-system 1.3.0) and is ignored. Protocol limits are read
// by the host too — @henglosio/workflow's protocolLimits — so both sides of
// the link always agree.
export type PlatformSetting = zod.infer<typeof PlatformSettingSchema>;

// Ties one limit to another (with the overrides applied): `key` must be
// at least / at most `other + plus`, e.g. the receive buffer must hold a whole
// packet. Checked by the hosting (before a session) and by the studio.
export const PlatformRuleSchema = zod.union([
	zod.object({ key: zod.string(), atLeast: zod.string(), plus: zod.number().int().default(0), message: zod.string() }),
	zod.object({ key: zod.string(), atMost: zod.string(), plus: zod.number().int().default(0), message: zod.string() }),
]);

// Ties one limit to another (with the overrides applied): `key` must be
// at least / at most `other + plus`, e.g. the receive buffer must hold a whole
// packet. Checked by the hosting (before a session) and by the studio.
export type PlatformRule = zod.infer<typeof PlatformRuleSchema>;

/**
 * Every problem with `overrides` against what a platform declares — out of
 * range, or a broken rule — by the key to show it on. Empty when the build
 * will accept them. Keys the platform doesn't declare are ignored (the build
 * skips them too).
 */
export const checkPlatformSettings = (settings: PlatformSetting[], rules: PlatformRule[], overrides: Record<string, unknown>): Record<string, string> => {
	const problems: Record<string, string> = {};
	const effective: Record<string, number> = {};

	for (const setting of settings) {
		const value = overrides[setting.key];
		if (value === undefined) {
			effective[setting.key] = setting.default;
			continue;
		}
		const error = platformSettingError(setting, value);
		if (error) problems[setting.key] = error;
		else effective[setting.key] = value as number;
	}

	for (const rule of rules) {
		const other = "atLeast" in rule ? rule.atLeast : rule.atMost;
		const value = effective[rule.key];
		const bound = effective[other];
		if (value === undefined || bound === undefined || problems[rule.key]) continue;
		const limit = bound + rule.plus;
		const broken = "atLeast" in rule ? value < limit : value > limit;
		if (broken) problems[rule.key] = `${rule.message} (${rule.key} = ${value}, needs ${"atLeast" in rule ? "≥" : "≤"} ${limit})`;
	}

	return problems;
};

/** Why `value` can't be `setting`'s override, or null when it can. */
export const platformSettingError = (setting: PlatformSetting, value: unknown): string | null => {
	if (typeof value !== "number" || !Number.isInteger(value)) return `${setting.key} must be a whole number.`;
	if (value < setting.min || value > setting.max) return `${setting.key} must be between ${setting.min} and ${setting.max}.`;
	return null;
};

// The platform is the runtime — Python only, no code of its own to run. `hio`
// builds it, in the board's image, with the board's mpy-cross: `runtime`
// says what it is.
export const PlatformManifestSchema = zod.object({
	kind: zod.literal("platform"),
	name: zod.string(),
	schemaVersion: zod.number().int().positive(),
	version: zod.string(),
	runtime: zod.object({
		// The runtime's packages (folders of .py files): frozen into the board's
		// firmware when its script builds one, else compiled to .mpy.
		packages: zod.array(zod.string()).min(1),
		// Copied to the board as .py — MicroPython never runs main.py or boot.py as .mpy.
		files: zod.array(zod.string()).default([]),
	}),
	// What a workflow can override at build time — see PlatformSettingSchema.
	settings: zod.array(PlatformSettingSchema).optional(),
	rules: zod.array(PlatformRuleSchema).optional(),
});

// ── Component manifest ────────────────────────────────────────────────────────

// No `build` field — components don't compile into the firmware. Every action
// is a MicroPython module (its `script`, relative to the package root) that
// the platform's build compiles to .mpy and the driver uploads as a file.
export const ComponentManifestSchema = zod.object({
	kind: zod.literal("component"),
	name: zod.string(),
	schemaVersion: zod.number().int().positive(),
	dependences: zod.object({
		platform: zod.string(),
		// What its actions need of the board — wifi, bluetooth… (checked
		// against @henglosio/workflow's CAPABILITIES when its schema is read).
		capabilities: zod.array(zod.string()).optional(),
	}),
	// Opaque on purpose — the actual shape (displayName/actions/configurations/
	// ...) is @henglosio/workflow's ComponentSchema, not shared's. Keeping it
	// untyped here avoids shared depending on workflow just to pass this blob
	// through; callers that need it typed re-parse manifest.schema themselves
	// (see PackageRegistryService.fetchPackage).
	schema: zod.unknown(),
});

// ── Board manifest ────────────────────────────────────────────────────────────

// A board is its pins (`ui.schema`) and how to get MicroPython onto it — see
// hio-firmware (Python), the script's contract.
export const BoardFirmwareSchema = zod.object({
	// The MicroPython version the board runs: what the runtime and the
	// components compile for (a .mpy only imports on that version).
	micropython: zod.string(),
	// The Docker image the build and the flash run in. Any image with Python
	// 3.10+ and the board's tools — the official ones are henglosio/workbench-*.
	// The driver brings hio-firmware, what runs the script, into it.
	image: zod.string().min(1),
	// The Python file that builds and writes the firmware (see hio-firmware),
	// in any folder of the package (relative to this manifest).
	script: zod.string().regex(/\.py$/, "must be a .py file").refine(script => !script.split(/[\\/]/).includes(".."), "must be inside the package"),
	// How its firmware can be written, the preferred first: the studio offers
	// these, and the script gets the one picked (ctx.method).
	methods: zod.array(zod.enum(["serial", "uf2"])).min(1).default(["serial"]),
});

/** A board package's manifest.yaml. */
export const BoardManifestSchema = zod.object({
	kind: zod.literal("board"),
	name: zod.string(),
	schemaVersion: zod.number().int().positive(),
	dependences: zod.object({
		platform: zod.string(),
	}),
	ui: zod.object({
		schema: zod.string(),
	}),
	firmware: BoardFirmwareSchema,
	// How the studio compiles and writes it by itself, in the browser: a
	// firmware that's ready (no build — the runtime goes as .mpy, compiled for
	// firmware.micropython) and the tool it's written with. Absent: only through
	// a driver, which runs firmware.script.
	browser: BoardBrowserSchema.omit({ micropython: true }).optional(),
	// The parameters of its firmware: the studio shows a form, and the firmware
	// script gets the values picked. Not for secrets.
	options: zod.array(BoardOptionSchema).optional(),
	// What it offers besides its pins — wifi, bluetooth… Absent: not said
	// (nothing is checked against it).
	capabilities: zod.array(zod.string()).optional(),
});

// ── Union ─────────────────────────────────────────────────────────────────────

export const ManifestSchema = zod.discriminatedUnion("kind", [
	PlatformManifestSchema,
	ComponentManifestSchema,
	BoardManifestSchema,
]);
