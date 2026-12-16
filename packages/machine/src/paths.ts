import type { MachinePaths } from "./Machine.js";

/** Where every machine — a container, a VM — has the board, the platform and its cache. */
export const MACHINE_PATHS: MachinePaths = {
	board: "/workspace/packages/board",
	platform: "/workspace/packages/platform",
	cache: "/root/.cache/hio",
};

/** Where a machine has the hio-firmware it runs its steps with: what goes on its PYTHONPATH. */
export const FIRMWARE_PATH = "/opt/henglosio/python";
