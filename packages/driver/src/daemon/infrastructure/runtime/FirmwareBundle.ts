import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { injectable } from "tsyringe";

// What's in a bundle: the `henglosio` namespace, with firmware/ in it.
const PACKAGE = path.join("henglosio", "firmware", "__init__.py");

/**
 * Where this driver's hio-firmware is — what every machine runs its steps with.
 * A runtime copies it in before a step, so what runs in a machine always speaks
 * this driver's protocol, whatever its image has.
 *
 * Looked for in HIO_FIRMWARE_SRC, then next to this code (dist/hio-firmware of
 * the `hio` this driver ships in), then in the monorepo's packages/hio-firmware
 * (a driver run from its sources).
 */
@injectable()
export class FirmwareBundle {

	private found: string | undefined;

	/** The folder that holds henglosio/firmware — what goes on a machine's PYTHONPATH. */
	async root(): Promise<string> {
		if (this.found) return this.found;
		const here = path.dirname(fileURLToPath(import.meta.url));
		const candidates = [
			process.env["HIO_FIRMWARE_SRC"],
			path.join(here, "hio-firmware"),
			...ancestors(here).map(dir => path.join(dir, "packages", "hio-firmware", "src")),
		].filter((candidate): candidate is string => !!candidate);

		for (const candidate of candidates) {
			if (await fs.stat(path.join(candidate, PACKAGE)).then(stat => stat.isFile(), () => false)) {
				return this.found = candidate;
			}
		}
		throw new Error(`hio-firmware isn't with this driver (looked in ${candidates.join(", ")}) — set HIO_FIRMWARE_SRC to its src folder.`);
	}

}

// `dir` and every folder above it.
function ancestors(dir: string): string[] {
	const all: string[] = [];
	for (let current = dir; ; current = path.dirname(current)) {
		all.push(current);
		if (path.dirname(current) === current) return all;
	}
}
