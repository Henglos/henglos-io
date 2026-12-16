import { defineConfig } from "tsdown";

export default defineConfig({
  // main: the development entry. commands: what the Henglos IO CLI
  // (apps/cli) bundles as `hio driver …`; machine: what its `hio firmware`
  // runs a board's steps with.
  entry: ["src/main.ts", "src/commands.ts", "src/machine.ts"],
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  platform: "node",
  tsconfig: "./tsconfig.json"
});
