import { injectable } from "tsyringe";
import { makeBoardFolder } from "@henglosio/machine";
import type { FsListOut } from "@henglosio/shared";
import { TaskContext } from "../../../domain/entities/TaskContext.js";
import { BoardFilesService } from "../../services/BoardFiles.service.js";

/** Makes a folder, and the ones above it that are missing. Answers the tree after it. */
@injectable()
export class MakeBoardFolderUseCase {

	constructor(private readonly boardFiles: BoardFilesService) {}

	async execute(port: string, path: string, ctx: TaskContext): Promise<FsListOut> {
		return this.boardFiles.withRepl(port, ctx, repl => makeBoardFolder(repl, path));
	}

}
