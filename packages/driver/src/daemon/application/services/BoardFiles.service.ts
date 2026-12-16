import { injectable } from "tsyringe";
import { TaskContext } from "../../domain/entities/TaskContext.js";
import { ReplSession } from "./ReplSession.service.js";

// What's done to the board's files (the scripts, the paths' checks) is
// @henglosio/machine's boardFiles — the same from the browser. Here: the port
// of this computer they go through.

/**
 * What the fs use cases share: a session on the board's raw REPL. Opening it
 * stops the board's program; closing soft-resets it, so it plays again.
 */
@injectable()
export class BoardFilesService {

	/** How the board's REPL is opened — tests open a fake one. */
	open: (port: string) => Promise<ReplSession> = port => ReplSession.open(port);

	/** Runs `run` on the board's REPL, closing it afterwards. */
	async withRepl<T>(port: string, ctx: TaskContext, run: (repl: ReplSession) => Promise<T>): Promise<T> {
		const repl = await this.open(port);
		// A cancel closes the REPL under what it's doing, which then fails.
		const onAbort = () => { void repl.close(true); };
		ctx.signal.addEventListener("abort", onAbort, { once: true });
		try {
			return await run(repl);
		} finally {
			ctx.signal.removeEventListener("abort", onAbort);
			await repl.close(true);
		}
	}

}
