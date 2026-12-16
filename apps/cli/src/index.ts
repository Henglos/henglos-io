#!/usr/bin/env node
/**
 * Entry point of `hio`, the Henglos IO command line.
 *
 * - `hio firmware` — try a board's firmware script in its image, the way the
 *   driver runs it, without the studio.
 * - `hio create` / `hio lint` — write a new board or component from a
 *   template, and check a package before publishing it.
 * - `hio driver …` — run this machine as a driver (defined in
 *   `@henglosio/driver`).
 */

import "dotenv/config";
import { registerDriverCommands } from "@henglosio/driver/commands";
import cli from "./cli.js";
import { registerCreateCommand } from "./commands/create.command.js";
import { registerFirmwareCommand } from "./commands/firmware.command.js";
import { registerLintCommand } from "./commands/lint.command.js";

cli.name("hio").description("Henglos IO — create and check packages, try a board's firmware, and run this machine as a driver");

registerCreateCommand(cli);
registerLintCommand(cli);
registerFirmwareCommand(cli);
// Loaded on demand: the other commands never load the driver.
registerDriverCommands(cli);

await cli.parseAsync(process.argv);
