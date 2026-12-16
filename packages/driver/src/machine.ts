// A build machine and what runs in it — for the Henglos IO CLI's `hio firmware`,
// which runs a board's steps the way the driver does, on a machine of its own.

export * from "@henglosio/machine";
export { lineChannel } from "./daemon/domain/machine/StepChannel.js";
export { FsBuildOutput } from "./daemon/infrastructure/runtime/FsBuildOutput.js";
