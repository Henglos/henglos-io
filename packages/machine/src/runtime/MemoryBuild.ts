import type { BuildOutput } from "../Machine.js";
import type { BuildFiles } from "../install/installWorkflow.js";

/** A build kept in memory: what a build writes (BuildOutput) and what an install reads (BuildFiles). */
export class MemoryBuild implements BuildOutput, BuildFiles {

	readonly files = new Map<string, Uint8Array>();

	async clear(): Promise<void> {
		this.files.clear();
	}

	async write(path: string, data: Uint8Array, append: boolean): Promise<void> {
		const before = append ? this.files.get(path) : undefined;
		if (!before) {
			this.files.set(path, data.slice());
			return;
		}
		const joined = new Uint8Array(before.length + data.length);
		joined.set(before);
		joined.set(data, before.length);
		this.files.set(path, joined);
	}

	async list(): Promise<string[]> {
		return [...this.files.keys()];
	}

	async read(path: string): Promise<Uint8Array> {
		const data = this.files.get(path);
		if (!data) throw new Error(`${path} isn't in the build.`);
		return data;
	}
}
