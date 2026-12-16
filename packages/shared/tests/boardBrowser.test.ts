import { readFileSync } from "fs";
import path from "path";
import YAML from "yaml";
import { describe, expect, test } from "vitest";
import { BoardManifestSchema } from "../src/index.js";

const BASE = {
	kind: "board",
	name: "Test Board",
	schemaVersion: 1,
	dependences: { platform: "^3.0.0" },
	ui: { schema: "./src/board.schema.yaml" },
	firmware: { micropython: "1.29.0", image: "test/workbench:1", script: "./src/firmware.py" },
};
const FIRMWARE = { url: "https://micropython.org/resources/firmware/X.bin", sha256: "a".repeat(64) };

const parse = (browser: unknown) => BoardManifestSchema.safeParse({ ...BASE, browser });

describe("A board manifest's browser section", () => {

	test("is optional: without it, the board works only through a driver", () => {
		expect(BoardManifestSchema.safeParse(BASE).success).toBe(true);
	});

	test("esptool: the chip and where the image goes", () => {
		expect(parse({ firmware: FIRMWARE, flash: { tool: "esptool", chip: "esp32s3", offset: "0x0" } }).success).toBe(true);
		expect(parse({ firmware: FIRMWARE, flash: { tool: "esptool", chip: "esp32", offset: "4096" } }).success).toBe(false);
		expect(parse({ firmware: FIRMWARE, flash: { tool: "esptool", offset: "0x1000" } }).success).toBe(false);
	});

	test("uf2: nothing else", () => {
		expect(parse({ firmware: FIRMWARE, flash: { tool: "uf2" } }).success).toBe(true);
		expect(parse({ firmware: FIRMWARE, flash: { tool: "uf2", offset: "0x0" } }).success).toBe(false);
	});

	test("an unknown tool, an http URL or a bad sha256 is refused", () => {
		expect(parse({ firmware: FIRMWARE, flash: { tool: "picotool" } }).success).toBe(false);
		expect(parse({ firmware: { ...FIRMWARE, url: "http://example.com/x.bin" }, flash: { tool: "uf2" } }).success).toBe(false);
		expect(parse({ firmware: { ...FIRMWARE, sha256: "ABC" }, flash: { tool: "uf2" } }).success).toBe(false);
	});

	test("the micropython is the manifest's firmware.micropython, not the section's", () => {
		expect(parse({ micropython: "1.29.0", firmware: FIRMWARE, flash: { tool: "uf2" } }).success).toBe(false);
	});

	test.each(["Esp32", "RaspberryPiPico"])("the library's %s has one", (board) => {
		const file = path.join(__dirname, "..", "..", "library", "boards", board, "manifest.yaml");
		const manifest = BoardManifestSchema.parse(YAML.parse(readFileSync(file, "utf-8")));
		expect(manifest.browser).toBeDefined();
	});

});
