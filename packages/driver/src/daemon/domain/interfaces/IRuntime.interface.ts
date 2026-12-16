import type { Machine, StepContext } from "@henglosio/machine";

/** What a workflow's machine is made with. */
export type MachineSpec = {
	workflowId: string;
	/** What the machine is for — another key, another machine (the old one goes). */
	key: string;
	/** What it runs: a Docker image, a VM's disk… — the board's firmware.image. */
	image: string;
	/** The packages, on this computer — the runtime makes them the machine's. */
	mounts: { board: string; platform: string };
};

/**
 * Where a workflow's build machine comes from: Docker today — a local process
 * tomorrow. A runtime makes (or reuses) the machine; what runs in it
 * and how the driver talks to it is the same whatever the runtime (Machine).
 */
export abstract class IRuntime {

	abstract readonly kind: string;

	/** Whether this runtime can run machines here — and why not. */
	abstract available(): Promise<{ ok: true } | { ok: false; reason: string }>;

	/** The workflow's machine for `spec`: the one it has when it's for the same key, a new one otherwise. */
	abstract machine(spec: MachineSpec, ctx: StepContext & { info(line: string): void }): Promise<Machine>;

	/** Whether the workflow has a machine made for `key`. */
	abstract exists(workflowId: string, key: string): Promise<boolean>;

	/** Removes the workflow's machine, if it has one. */
	abstract destroy(workflowId: string): Promise<void>;

}
