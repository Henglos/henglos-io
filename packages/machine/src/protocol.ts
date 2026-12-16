// What passes between the driver and hio-firmware, the step running in a build
// machine (protocol 1) — one JSON object per line, the step's on its stdout,
// the driver's on its stdin, whatever the runtime. The Python side of it is
// packages/hio-firmware's core/protocol.py: the two change together.

/** The version `start` carries: a machine with another hio-firmware refuses to run. */
export const PROTOCOL = 1;

/** What a machine runs: the board's script's three steps, and compile. */
export type StepName = "prepare" | "build" | "flash" | "compile";

/** How a board's firmware can be written. */
export type FlashMethodName = "serial" | "uf2";

// ── What a build leaves (as `file` messages, into the workflow's build folder) ──

/** In every build: a BuildInfo — not installed on the board. */
export const BUILD_INFO = "build.json";

/** In the build, when the board's script froze the runtime into a firmware: a FirmwareInfo. */
export const FIRMWARE_INFO = "firmware.json";

/** In the build: the firmware the board's script built, with the runtime frozen in. */
export const FIRMWARE_IMAGE = "firmware.bin";

/** What BUILD_INFO holds. */
export type BuildInfo = {
	/** The sha256 of the board's mpy-cross (its prepare's) — what compiled the build. */
	mpyCross: string;
	micropython: string;
};

/** What FIRMWARE_INFO holds. */
export type FirmwareInfo = {
	/** Which build of the runtime is frozen in — the board's hio_build.BUILD_ID. */
	buildId: string;
	micropython: string;
	/** The image, next to FIRMWARE_INFO. */
	image: string;
};

// ── start's input ────────────────────────────────────────────────────────────

/** The board, as a step needs it — its package already validated by the driver. */
export type BoardInput = {
	/** Its package, as the machine sees it. */
	path: string;
	name: string;
	/** Its firmware.script, relative to the package. */
	script: string;
	micropython: string;
	image: string;
	/** Its options' scopes — what a change redoes. */
	options: { key: string; scope?: string }[];
};

/** The platform — the runtime — as a step needs it. */
export type PlatformInput = {
	/** Its package, as the machine sees it. */
	path: string;
	version: string;
	/** The runtime's packages (folders of the platform) and its plain files (main.py…). */
	packages: string[];
	files: string[];
};

export type FlashInput = {
	method: FlashMethodName;
	baudrate: number;
	erase: boolean;
	/** The build whose firmware to write — null: the board's stock one. */
	firmware: string | null;
};

export type StepInput = {
	board: BoardInput;
	platform: PlatformInput;
	/** The cache kept between builds, as the machine sees it. */
	cache: string;
	/** The board's options: the workflow's values, or the defaults. */
	options: Record<string, string>;
	/** prepare: run the board's prepare again, even when it already succeeded. */
	force?: boolean;
	flash?: FlashInput;
	modules?: { name: string; source: string }[];
};

// ── Messages ─────────────────────────────────────────────────────────────────

/** What a step refused or failed with: `id` says what, the message why. */
export type MessageError = { id: string; message: string };

/** From the machine. */
export type MachineMessage =
	| { type: "log"; data: string }
	| { type: "phase"; phase: string }
	| { type: "request"; id: number; method: string; options: Record<string, unknown> }
	| { type: "release"; id: number }
	| { type: "bytes"; id: number; data: string }
	| { type: "file"; path: string; data: string; more: boolean }
	| { type: "result"; value: unknown }
	| ({ type: "error" } & MessageError);

/** From the driver. */
export type DriverMessage =
	| { type: "start"; protocol: number; step: StepName; input: StepInput }
	| { id: number; ok: true; connection?: Record<string, unknown> }
	| { id: number; ok: false; error: MessageError }
	| { type: "bytes"; id: number; data: string };
