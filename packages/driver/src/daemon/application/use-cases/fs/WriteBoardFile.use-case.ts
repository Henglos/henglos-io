import { injectable } from "tsyringe";
import { writeBoardFile } from "@henglosio/machine";
import type { FsListOut } from "@henglosio/shared";
import { TaskContext } from "../../../domain/entities/TaskContext.js";
import { BoardFilesService } from "../../services/BoardFiles.service.js";

/** `data` to `path` — a new file or over an old one; the folders it's in made first. Answers the tree after it. */
@injectable()
export class WriteBoardFileUseCase {

	constructor(private readonly boardFiles: BoardFilesService) {}

	async execute(port: string, path: string, data: Uint8Array, ctx: TaskContext): Promise<FsListOut> {
		return this.boardFiles.withRepl(port, ctx, repl => writeBoardFile(repl, path, data));
	}

}
