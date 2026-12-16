import { injectable } from "tsyringe";
import { renameBoardFile } from "@henglosio/machine";
import type { FsListOut } from "@henglosio/shared";
import { TaskContext } from "../../../domain/entities/TaskContext.js";
import { BoardFilesService } from "../../services/BoardFiles.service.js";

/** `path` to `to` — a rename in the same folder, a move to another. Never over something. Answers the tree after it. */
@injectable()
export class RenameBoardFileUseCase {

	constructor(private readonly boardFiles: BoardFilesService) {}

	async execute(port: string, path: string, to: string, ctx: TaskContext): Promise<FsListOut> {
		return this.boardFiles.withRepl(port, ctx, repl => renameBoardFile(repl, path, to));
	}

}
