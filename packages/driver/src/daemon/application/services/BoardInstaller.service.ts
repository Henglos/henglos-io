import fs from "fs/promises";
import path from "path";
import { injectable } from "tsyringe";
import { syncBoard, type InstallProgress, type PackageSources, type SyncBoardFiles } from "@henglosio/machine";
import type { BoardInstall } from "@henglosio/shared";
import type { ModuleCompiler } from "./MpyCompiler.service.js";
import { PackageService } from "./PackageService.service.js";

// What a session puts on the board before its first frame is
// @henglosio/machine's syncBoard — the same in a browser. Here: the
// components' sources come from this driver's package cache.

export { relativeImports } from "@henglosio/machine";
export type { InstallProgress };

/** What BoardInstaller needs of the board — ReplSession, or a fake in tests. */
export type BoardFiles = SyncBoardFiles;

/**
 * Puts on the board what a session needs before its first frame (see the hosting's
 * BuildBoardInstall): the components' compiled modules, the attached files and the credentials.
 * Only what changed is written — the board keeps an index of what's there, by hash — and what
 * no session needs any more is removed.
 */
@injectable()
export class BoardInstaller {

	constructor(private readonly packages: PackageService) {}

	/** `compiler`: the board's mpy-cross — MpyCompiler.forWorkflow(the session's workflow). */
	async sync(board: BoardFiles, install: BoardInstall, log: InstallProgress, compiler: ModuleCompiler): Promise<void> {
		await syncBoard(board, install, this.sources(), compiler, log);
	}

	// A component's files, from its folder in the cache — installed there first when it isn't yet.
	private sources(): PackageSources {
		const folders = new Map<string, Promise<string>>();
		const folder = (name: string, version: string) => {
			const key = `${name}@${version}`;
			let pending = folders.get(key);
			if (!pending) {
				pending = (async () => {
					const cached = await this.packages.getPackage(name, version) ?? await this.packages.install(name, version);
					if (!cached) throw new Error(`Couldn't get ${name}@${version} on this driver.`);
					return cached.path;
				})();
				folders.set(key, pending);
			}
			return pending;
		};
		return {
			read: async (component, file) => {
				const root = await folder(component.name, component.version);
				const full = path.resolve(root, file);
				// Never outside the package.
				if (path.relative(root, full).startsWith("..")) return null;
				return fs.readFile(full, "utf-8").catch(() => null);
			},
		};
	}

}
