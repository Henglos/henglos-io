// Copies mpy-cross's WebAssembly (one .wasm per .mpy ABI, @vshymanskyy/mpy-cross-wasm)
// into public/mpy-cross/, so the browser compile (features/browser-runtime)
// fetches the one its board's MicroPython needs as a plain static file. Runs
// before dev/build; the copies are gitignored — package.json is the source of truth.

import { copyFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
// The package's entry is build/index.js, next to the .wasm files.
const source = dirname(require.resolve("@vshymanskyy/mpy-cross-wasm"));
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "mpy-cross");

const fresh = (from, to) => {
	try {
		const a = statSync(from);
		const b = statSync(to);
		return a.size === b.size && a.mtimeMs <= b.mtimeMs;
	} catch {
		return false;
	}
};

mkdirSync(target, { recursive: true });
let copied = 0;
for (const name of readdirSync(source).filter(name => name.endsWith(".wasm"))) {
	if (fresh(join(source, name), join(target, name))) continue;
	copyFileSync(join(source, name), join(target, name));
	copied++;
}
if (copied > 0) console.log(`[mpy-cross] ${copied} .wasm copied to ${target}`);
