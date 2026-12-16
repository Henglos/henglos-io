import { PassThrough } from "node:stream";
import type Dockerode from "dockerode";
import { Machine, type MachinePaths, type StepContext } from "@henglosio/machine";
import { lineChannel, type StepChannel } from "../../../domain/machine/StepChannel.js";
import { FIRMWARE_PATH } from "@henglosio/machine";

/**
 * A workflow's build container. A step is `python3 -m henglosio.firmware`, run
 * with docker exec: its stdin and stdout attached (no TTY — stdout and stderr
 * stay apart, and nothing rewrites the bytes), stdout the channel, stderr the log.
 */
export class DockerMachine extends Machine {

	constructor(
		private readonly docker: Dockerode,
		private readonly name: string,
		readonly paths: MachinePaths,
	) {
		super();
	}

	protected async open(ctx: StepContext): Promise<StepChannel> {
		const container = this.docker.getContainer(this.name);
		const exec = await container.exec({
			Cmd: ["python3", "-m", "henglosio.firmware"],
			AttachStdin: true,
			AttachStdout: true,
			AttachStderr: true,
			Tty: false,
			WorkingDir: "/workspace",
			Env: [
				"HOME=/root",
				`PYTHONPATH=${FIRMWARE_PATH}`,
				"PYTHONUNBUFFERED=1",
				"PYTHONUTF8=1",
				"PYTHONDONTWRITEBYTECODE=1",
			],
		});
		// hijack: one socket — written, the step's stdin; read, its stdout and
		// stderr, multiplexed (demuxStream takes them apart).
		const stream = await exec.start({ hijack: true, stdin: true });

		const stdout = new PassThrough();
		const stderr = new PassThrough();
		this.docker.modem.demuxStream(stream, stdout, stderr);
		stderr.on("data", (chunk: Buffer) => ctx.log("stderr", chunk.toString()));

		// An exec can't be killed: stopping the container ends its process tree.
		// The container is per workflow and comes back on the next step.
		const onAbort = () => { container.stop({ t: 2 }).catch(() => {}); };
		ctx.signal.addEventListener("abort", onAbort, { once: true });

		const exit = new Promise<number>((resolve) => {
			let ended = false;
			const end = async () => {
				if (ended) return;
				ended = true;
				ctx.signal.removeEventListener("abort", onAbort);
				stdout.end();
				stderr.end();
				const info = await exec.inspect().catch(() => null);
				resolve(info?.ExitCode ?? -1);
			};
			stream.once("end", end);
			stream.once("close", end);
			stream.once("error", end);
		});

		return lineChannel(stream, stdout, exit);
	}

	/** Stops the container: it isn't needed until the next step, which starts it again. */
	override async release(): Promise<void> {
		await this.docker.getContainer(this.name).stop().catch(() => {});
	}

}
