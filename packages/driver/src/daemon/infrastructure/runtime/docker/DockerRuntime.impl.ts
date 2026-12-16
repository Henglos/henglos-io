import { createHash } from "node:crypto";
import Dockerode from "dockerode";
import { create as createTar } from "tar";
import { injectable } from "tsyringe";
import { IRuntime, type MachineSpec } from "../../../domain/interfaces/IRuntime.interface.js";
import { FIRMWARE_PATH, MACHINE_PATHS, type Machine, type StepContext } from "@henglosio/machine";
import { FirmwareBundle } from "../FirmwareBundle.js";
import { DockerMachine } from "./DockerMachine.js";

// Bumped when a container's make-up changes (mounts, command…): an older one is recreated.
const CONTAINER_LAYOUT = "4";

// Where a container sees what the driver gives it.
const PATHS = MACHINE_PATHS;

// One cache per image, shared by the containers that run it: what a build
// fetches once — what the board's prepare sets up (MicroPython's source, its
// mpy-cross, a toolchain of a few GB) and the firmware it built. Per image: any
// image can write to it, and what one leaves there must not end up in another's firmware.
const cacheVolume = (image: string) => `henglosio-build-cache-${createHash("sha256").update(image).digest("hex").slice(0, 16)}`;

const containerName = (workflowId: string) => `henglosio-${workflowId}`;

const KEY_LABEL = "henglosio.key";

/**
 * Machines as Docker containers (dockerode, the local daemon's socket): one per
 * workflow, made from its board's image and kept between steps — stopped when
 * none runs — with the board and the platform mounted read-only and the image's
 * build cache as a volume.
 */
@injectable()
export class DockerRuntime extends IRuntime {

	readonly kind = "docker";
	private readonly docker = new Dockerode();

	constructor(private readonly bundle: FirmwareBundle) {
		super();
	}

	async available(): Promise<{ ok: true } | { ok: false; reason: string }> {
		try {
			await this.docker.ping();
			return { ok: true };
		} catch (err) {
			return { ok: false, reason: `Docker doesn't answer — is it running? (${err instanceof Error ? err.message : String(err)})` };
		}
	}

	async machine(spec: MachineSpec, ctx: StepContext & { info(line: string): void }): Promise<Machine> {
		const name = containerName(spec.workflowId);
		const key = `${spec.key}/${CONTAINER_LAYOUT}`;
		const container = this.docker.getContainer(name);

		const existing = await container.inspect().catch(() => null);
		if (existing && existing.Config.Labels?.[KEY_LABEL] !== key) {
			await container.remove({ force: true });
		}

		if (!existing || existing.Config.Labels?.[KEY_LABEL] !== key) {
			ctx.info(`Making the build machine from ${spec.image}.`);
			await this.pullIfMissing(spec.image, ctx);
			ctx.signal.throwIfAborted();
			await this.docker.createContainer({
				name,
				Image: spec.image,
				Cmd: ["sleep", "infinity"],
				Labels: { [KEY_LABEL]: key, "henglosio.workflow": spec.workflowId },
				HostConfig: {
					Mounts: [
						{ Type: "bind", Source: hostPath(spec.mounts.board), Target: PATHS.board, ReadOnly: true },
						{ Type: "bind", Source: hostPath(spec.mounts.platform), Target: PATHS.platform, ReadOnly: true },
						{ Type: "volume", Source: cacheVolume(spec.image), Target: PATHS.cache, ReadOnly: false },
					],
					// The steps talk to the driver over stdin/stdout; the network is
					// only for what a board's prepare fetches (MicroPython, its SDK).
					NetworkMode: "bridge",
				},
			});
		}

		await this.start(name);
		// This driver's hio-firmware, every time: the image's own — if it has one —
		// may speak another protocol.
		await container.putArchive(await this.firmwareArchive(), { path: "/" });
		return new DockerMachine(this.docker, name, PATHS);
	}

	async exists(workflowId: string, key: string): Promise<boolean> {
		const info = await this.docker.getContainer(containerName(workflowId)).inspect().catch(() => null);
		return info?.Config.Labels?.[KEY_LABEL] === `${key}/${CONTAINER_LAYOUT}`;
	}

	async destroy(workflowId: string): Promise<void> {
		await this.docker.getContainer(containerName(workflowId)).remove({ force: true }).catch(() => {});
	}

	private async start(name: string): Promise<void> {
		const container = this.docker.getContainer(name);
		try {
			await container.start();
		} catch (err) {
			// 304: already running.
			const info = await container.inspect();
			if (!info.State.Running) throw err;
		}
	}

	private async pullIfMissing(image: string, ctx: StepContext & { info(line: string): void }): Promise<void> {
		if (await this.docker.getImage(image).inspect().then(() => true, () => false)) return;
		ctx.info(`Pulling ${image}...`);
		await new Promise<void>((resolve, reject) => {
			this.docker.pull(image, (err: Error | null, stream?: NodeJS.ReadableStream) => {
				if (err || !stream) return reject(err ?? new Error("The pull returned no stream."));
				this.docker.modem.followProgress(
					stream,
					(followErr: Error | null) => followErr ? reject(followErr) : resolve(),
					(event: Record<string, unknown>) => {
						const status = String(event["status"] ?? "").trim();
						const id = event["id"] ? `[${event["id"]}] ` : "";
						const progress = event["progress"] ? ` ${event["progress"]}` : "";
						if (status) ctx.info(`${id}${status}${progress}`);
					},
				);
			});
		});
	}

	// hio-firmware as a tar to extract at / — its files under FIRMWARE_PATH.
	private async firmwareArchive(): Promise<Buffer> {
		const root = await this.bundle.root();
		const pack = createTar({
			cwd: root,
			portable: true,
			prefix: FIRMWARE_PATH.replace(/^\//, ""),
			filter: (file) => !file.includes("__pycache__"),
		}, ["henglosio"]);
		const chunks: Buffer[] = [];
		for await (const chunk of pack as AsyncIterable<Buffer>) chunks.push(Buffer.from(chunk));
		return Buffer.concat(chunks);
	}

}

// A Windows path as Docker Desktop takes a bind's source.
function hostPath(path: string): string {
	return path.replace(/\\/g, "/");
}
