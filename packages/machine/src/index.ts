// @henglosio/machine — a board's build machine and what puts a workflow on a
// board, with no Node in it: the driver runs it with its own ports (Docker,
// serialport, the filesystem), a browser with its own (Web Serial, mpy-cross in WebAssembly, memory).

export * from "./protocol.js";
export { toBase64, fromBase64 } from "./base64.js";
export type { StepChannel } from "./StepChannel.js";
export {
	Machine,
	StepError,
	buildPath,
	type BuildOutput,
	type BuildResult,
	type CompileResult,
	type LogStream,
	type MachinePaths,
	type StepBroker,
	type StepContext,
	type StepJob,
} from "./Machine.js";
export { MACHINE_PATHS, FIRMWARE_PATH } from "./paths.js";

export type { SerialLink } from "./repl/SerialLink.js";
export { ReplSession, ReplError, REPL_BAUDRATE, pyString, type ReplOptions } from "./repl/ReplSession.js";
export { serialLinesFor, type SerialLineState } from "./repl/serialLines.js";
export { ReplTerminal } from "./repl/ReplTerminal.js";

export {
	listBoardFiles,
	readBoardFile,
	writeBoardFile,
	deleteBoardFile,
	makeBoardFolder,
	renameBoardFile,
	boardPath,
	parentFolders,
	notRoot,
	READ_CAP,
	type BoardFsEntry,
	type BoardFsList,
	type BoardFsRead,
} from "./fs/boardFiles.js";

export {
	installWorkflow,
	RUNTIME_DIRS,
	type BuildFiles,
	type InstallContext,
	type InstallHost,
	type InstallTarget,
} from "./install/installWorkflow.js";

export {
	syncBoard,
	relativeImports,
	sha256Hex,
	MpyCompileError,
	MpyCompilerUnavailable,
	type BoardFiles as SyncBoardFiles,
	type InstallCompiler,
	type InstallPlan,
	type InstallProgress,
	type MpyCompiled,
	type MpyModule,
	type PackageSources,
} from "./install/syncBoard.js";

export { readTar, readPackage, gunzip } from "./tar.js";
export {
	compileRuntime,
	runtimeModules,
	RuntimeCompileError,
	type ModuleCompiler,
	type RuntimeBuild,
	type RuntimeSource,
} from "./runtime/compileRuntime.js";
export { MemoryBuild } from "./runtime/MemoryBuild.js";
