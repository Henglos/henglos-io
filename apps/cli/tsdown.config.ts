import { cp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig } from "tsdown";

// hio-firmware — what the driver (bundled here) runs every board's steps with,
// in the build machine — goes with `hio`, next to its code: dist/hio-firmware,
// the folder a machine gets on its PYTHONPATH. So a machine always runs this
// version's, whatever its image has.
const FIRMWARE_SRC = fileURLToPath(new URL("../../packages/hio-firmware/src/henglosio", import.meta.url));
const FIRMWARE_DIST = fileURLToPath(new URL("./dist/hio-firmware/henglosio", import.meta.url));

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  platform: "node",
  shims: true,
  deps: {
    // The workspace's packages (unpublished) go in the bundle; npm packages
    // stay `dependencies` — the driver's include native ones (serialport,
    // dockerode) that can't be bundled.
    alwaysBundle: [/^@henglosio\//],
  },
  hooks: {
    "build:done": async () => {
      await rm(FIRMWARE_DIST, { recursive: true, force: true });
      await cp(FIRMWARE_SRC, FIRMWARE_DIST, {
        recursive: true,
        filter: (source) => !source.includes("__pycache__"),
      });
    },
  },
});
