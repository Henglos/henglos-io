import { defineConfig } from "tsdown";

// Neutral: the driver (Node) and the studio (a browser) both bundle it.
export default defineConfig({
  entry: ["src/index.ts", "src/mpy-cross.ts"],
  // The wasm package stays a dependency: its .mjs/.wasm files load each other.
  external: ["@vshymanskyy/mpy-cross-wasm"],
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  platform: "neutral",
});
