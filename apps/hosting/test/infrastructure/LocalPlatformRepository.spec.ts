import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { LocalPlatformRepository } from "@/infrastructure/platform/LocalPlatformRepository.impl";
import { readTarEntry } from "@/application/services/Tarball";
import type { IPlatformRepository } from "@/domain/repositories/IPlatformRepository.repo";

// The workspace's platform, served as its release: the tarball holds what the
// browser's compile reads — the runtime and the sdk, not only the manifest.
const DIR = path.resolve(__dirname, "../../../../packages/hio-system");
const VERSION = (JSON.parse(fs.readFileSync(path.join(DIR, "package.json"), "utf-8")) as { version: string }).version;

const fallback: IPlatformRepository = {
	list: jest.fn(async () => []),
	fetch: jest.fn(async () => Buffer.from("registry")),
};

describe("LocalPlatformRepository", () => {

	it("serves the local release laid out like the published tarball", async () => {
		const tgz = await new LocalPlatformRepository(DIR, fallback).fetch(VERSION);

		expect(readTarEntry(tgz, "package/manifest.yaml")).toContain("kind: platform");
		expect(readTarEntry(tgz, "package/package.json")).toContain(`"version": "${VERSION}"`);
		expect(readTarEntry(tgz, "package/main.py")).not.toBeNull();
		expect(readTarEntry(tgz, "package/boot.py")).not.toBeNull();
		expect(readTarEntry(tgz, "package/hio/__init__.py")).not.toBeNull();
		expect(readTarEntry(tgz, "package/henglosio/sdk/__init__.py")).not.toBeNull();
	});

	it("leaves __pycache__ out", async () => {
		const tgz = await new LocalPlatformRepository(DIR, fallback).fetch(VERSION);
		const names = tarNames(tgz);
		expect(names.some(name => name.includes("__pycache__"))).toBe(false);
	});

	it("asks the fallback for any other version", async () => {
		const tgz = await new LocalPlatformRepository(DIR, fallback).fetch("0.0.0-other");
		expect(tgz.toString()).toBe("registry");
	});

});

function tarNames(tgz: Buffer): string[] {
	const tar = gunzipSync(tgz);
	const text = (start: number, length: number) => tar.toString("utf-8", start, start + length).replace(/\0.*$/s, "");
	const names: string[] = [];
	for (let offset = 0; offset + 512 <= tar.length;) {
		const name = text(offset, 100);
		if (!name) break;
		const prefix = text(offset + 345, 155);
		names.push(prefix ? `${prefix}/${name}` : name);
		offset += 512 + Math.ceil(parseInt(text(offset + 124, 12).trim() || "0", 8) / 512) * 512;
	}
	return names;
}
