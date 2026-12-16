import { injectable } from "tsyringe";
import { readBoardFile } from "@henglosio/machine";
import type { FsReadOut } from "@henglosio/shared";
import { TaskContext } from "../../../domain/entities/TaskContext.js";
import { BoardFilesService } from "../../services/BoardFiles.service.js";

/** One file's bytes, as base64 — the first 128 KB of a bigger one (`truncated`). */
@injectable()
export class ReadBoardFileUseCase {

	constructor(private readonly boardFiles: BoardFilesService) {}

	async execute(port: string, path: string, ctx: TaskContext): Promise<FsReadOut> {
		return this.boardFiles.withRepl(port, ctx, repl => readBoardFile(repl, path));
	}

}
