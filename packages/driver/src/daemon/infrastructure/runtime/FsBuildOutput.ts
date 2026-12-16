import fs from "node:fs/promises";
import path from "node:path";
import type { BuildOutput } from "@henglosio/machine";

/** A build into a folder on this computer — a workflow's build folder. */
export class FsBuildOutput implements BuildOutput {

	constructor(private readonly dir: string) {}

	async clear(): Promise<void> {
		await fs.rm(this.dir, { recursive: true, force: true });
		await fs.mkdir(this.dir, { recursive: true });
	}

	async write(file: string, data: Uint8Array, append: boolean): Promise<void> {
		const target = path.join(this.dir, ...file.split("/"));
		if (append) {
			await fs.appendFile(target, data);
			return;
		}
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.writeFile(target, data);
	}

}
