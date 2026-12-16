import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { create as createTar } from "tar";
import type { IPlatformRepository } from "@/domain/repositories/IPlatformRepository.repo";

/**
 * The platform release in a folder, on top of the ones `fallback` offers: its
 * version is served from there, every other from `fallback`.
 */
export class LocalPlatformRepository implements IPlatformRepository {

	constructor(
		private readonly dir: string,
		private readonly fallback: IPlatformRepository,
	) {}

	async list(): Promise<string[]> {
		const local = await this.localVersion();
		const versions = await this.fallback.list();
		return local && !versions.includes(local) ? [...versions, local] : versions;
	}

	async fetch(version: string): Promise<Buffer> {
		if (version !== await this.localVersion()) return this.fallback.fetch(version);

		// Laid out like the published tarball (npm pack): the manifest, the runtime
		// (hio/, main.py, boot.py) and the sdk in henglosio/sdk — the browser's
		// compile reads them. The sdk is the workspace's packages/hio-sdk, put
		// there as the package's prepack (scripts/bundle-sdk.mjs) does.
		const stage = await fs.mkdtemp(path.join(os.tmpdir(), "hio-platform-"));
		try {
			const skipCache = { recursive: true, filter: (source: string) => path.basename(source) !== "__pycache__" };
			for (const entry of ["package.json", "manifest.yaml", "hio", "main.py", "boot.py"]) {
				await fs.cp(path.join(this.dir, entry), path.join(stage, entry), skipCache);
			}
			const sdk = path.resolve(this.dir, "..", "hio-sdk", "src", "henglosio", "sdk");
			if (await fs.stat(sdk).catch(() => null)) await fs.cp(sdk, path.join(stage, "henglosio", "sdk"), skipCache);

			const chunks: Buffer[] = [];
			const tar = createTar({ gzip: true, portable: true, cwd: stage, prefix: "package" }, await fs.readdir(stage));
			for await (const chunk of tar) chunks.push(Buffer.from(chunk as Uint8Array));
			return Buffer.concat(chunks);
		} finally {
			await fs.rm(stage, { recursive: true, force: true });
		}
	}

	private async localVersion(): Promise<string | null> {
		const pkgJson = await fs.readFile(path.join(this.dir, "package.json"), "utf-8").catch(() => null);
		return pkgJson ? (JSON.parse(pkgJson) as { version: string }).version : null;
	}
}
