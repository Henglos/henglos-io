import { defineConfig } from "tsdown";

// Neutral: the driver (Node) and the studio (a browser) both bundle it.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  platform: "neutral",
});
