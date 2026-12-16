import { injectable } from "tsyringe";
import { deleteBoardFile } from "@henglosio/machine";
import type { FsListOut } from "@henglosio/shared";
import { TaskContext } from "../../../domain/entities/TaskContext.js";
import { BoardFilesService } from "../../services/BoardFiles.service.js";

/** Deletes a file, or a folder with everything in it. Answers the tree after it. */
@injectable()
export class DeleteBoardFileUseCase {

	constructor(private readonly boardFiles: BoardFilesService) {}

	async execute(port: string, path: string, ctx: TaskContext): Promise<FsListOut> {
		return this.boardFiles.withRepl(port, ctx, repl => deleteBoardFile(repl, path));
	}

}
