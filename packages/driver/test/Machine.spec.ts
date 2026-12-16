import fs from "fs";
import os from "os";
import path from "path";
import readline from "readline";
import { PassThrough } from "stream";
import { afterEach, describe, expect, test } from "vitest";

import { Machine, StepError, type StepBroker, type StepContext, type StepJob } from "@henglosio/machine";
import { lineChannel, type StepChannel } from "../src/daemon/domain/machine/StepChannel.js";
import { FsBuildOutput } from "../src/daemon/infrastructure/runtime/FsBuildOutput.js";
import type { DriverMessage } from "@henglosio/machine";

type StepIO = {
	start: DriverMessage & { type: "start" };
	/** The driver's next message. */
	next(): Promise<DriverMessage>;
	send(message: unknown): void;
	/** A line that isn't a message. */
	raw(line: string): void;
};

// A machine whose step is `step`: it gets start, talks over the channel, and
// resolves to its exit code — the driver's side is the real one.
class FakeMachine extends Machine {
	readonly paths = { board: "/m/board", platform: "/m/platform", cache: "/m/cache" };
	constructor(private readonly step: (io: StepIO) => Promise<number>) { super(); }
	protected async open(): Promise<StepChannel> {
		const stdin = new PassThrough();
		const stdout = new PassThrough();
		const lines = readline.createInterface({ input: stdin })[Symbol.asyncIterator]();
		const next = async () => JSON.parse((await lines.next()).value as string) as DriverMessage;
		const exit = (async () => {
			const start = await next() as StepIO["start"];
			const code = await this.step({ start, next, send: (m) => stdout.write(`${JSON.stringify(m)}\n`), raw: (line) => stdout.write(`${line}\n`) });
			stdout.end();
			return code;
		})();
		return lineChannel(stdin, stdout, exit);
	}
}

function context() {
	const logs: string[] = [];
	const phases: string[] = [];
	const ctx: StepContext = { signal: new AbortController().signal, log: (_s, line) => logs.push(line), progress: (p) => phases.push(p) };
	return { ctx, logs, phases };
}

const job: StepJob = {
	board: { name: "Test", script: "src/firmware.py", micropython: "1.29.0", image: "test:1", options: [] },
	platform: { version: "3.0.0", packages: ["hio"], files: ["main.py"] },
	options: { variant: "spiram" },
};

const folders: string[] = [];
afterEach(() => { for (const f of folders.splice(0)) fs.rmSync(f, { recursive: true, force: true }); });

describe("Machine", () => {

	test("start carries the step and the job, with the machine's paths", async () => {
		let seen: StepIO["start"] | undefined;
		const machine = new FakeMachine(async ({ start, send }) => { seen = start; send({ type: "result", value: { mpy_cross: "/m/cache/mpy-cross" } }); return 0; });

		expect(await machine.prepare(job, context().ctx, { force: true })).toEqual({ mpyCross: "/m/cache/mpy-cross" });
		expect(seen).toMatchObject({
			type: "start", protocol: 1, step: "prepare",
			input: { board: { path: "/m/board", script: "src/firmware.py" }, platform: { path: "/m/platform", packages: ["hio"] }, cache: "/m/cache", options: { variant: "spiram" }, force: true },
		});
	});

	test("the log and the phases go to the task", async () => {
		const { ctx, logs, phases } = context();
		const machine = new FakeMachine(async ({ send }) => {
			send({ type: "phase", phase: "prepare" });
			send({ type: "log", data: "cloning…\n" });
			send({ type: "result", value: { mpy_cross: "x" } });
			return 0;
		});
		await machine.prepare(job, ctx);
		expect(phases).toEqual(["prepare"]);
		expect(logs).toEqual(["cloning…\n"]);
	});

	test("an error from the step fails it with its id", async () => {
		const machine = new FakeMachine(async ({ send }) => { send({ type: "error", id: "bad_script", message: "no prepare" }); return 1; });
		await expect(machine.prepare(job, context().ctx)).rejects.toMatchObject({ id: "bad_script", message: "no prepare" });
	});

	test("a step that ends without a result fails with its exit code", async () => {
		const machine = new FakeMachine(async () => 137);
		const error = await machine.prepare(job, context().ctx).catch((err: unknown) => err);
		expect(error).toBeInstanceOf(StepError);
		expect(error).toMatchObject({ id: "prepare_failed" });
		expect((error as Error).message).toContain("exit code 137");
	});

	test("a message the step has no use for is a broken protocol", async () => {
		const machine = new FakeMachine(async ({ send }) => { send({ type: "request", id: 1, method: "serial", options: {} }); return 1; });
		await expect(machine.prepare(job, context().ctx)).rejects.toMatchObject({ id: "protocol" });
	});

	test("a line that isn't a message fails the step", async () => {
		const machine = new FakeMachine(async ({ raw }) => { raw("Traceback (most recent call last):"); return 1; });
		await expect(machine.prepare(job, context().ctx)).rejects.toThrow("isn't a message");
	});

	test("build writes the files it sends — in chunks — into the output, emptied first", async () => {
		const output = fs.mkdtempSync(path.join(os.tmpdir(), "build-"));
		folders.push(output);
		fs.writeFileSync(path.join(output, "stale.mpy"), "old");

		const machine = new FakeMachine(async ({ send }) => {
			send({ type: "file", path: "hio/core/loop.mpy", data: Buffer.from("M\x06ab").toString("base64"), more: true });
			send({ type: "file", path: "hio/core/loop.mpy", data: Buffer.from("cd").toString("base64"), more: false });
			send({ type: "file", path: "main.py", data: Buffer.from("import hio\n").toString("base64"), more: false });
			send({ type: "result", value: { build_id: "abc", frozen: false, modules: 1 } });
			return 0;
		});

		expect(await machine.build(job, new FsBuildOutput(output), context().ctx)).toEqual({ buildId: "abc", frozen: false, modules: 1 });
		expect(fs.readFileSync(path.join(output, "hio", "core", "loop.mpy"), "latin1")).toBe("M\x06abcd");
		expect(fs.readFileSync(path.join(output, "main.py"), "utf-8")).toBe("import hio\n");
		expect(fs.existsSync(path.join(output, "stale.mpy"))).toBe(false);
	});

	test("build refuses a file outside its output", async () => {
		const output = fs.mkdtempSync(path.join(os.tmpdir(), "build-"));
		folders.push(output);
		const machine = new FakeMachine(async ({ send }) => { send({ type: "file", path: "../escaped.txt", data: "", more: false }); return 1; });
		await expect(machine.build(job, new FsBuildOutput(output), context().ctx)).rejects.toMatchObject({ id: "protocol" });
		expect(fs.existsSync(path.join(output, "..", "escaped.txt"))).toBe(false);
	});

	test("flash: requests, bytes and releases go to the broker, its answers back to the step", async () => {
		const calls: string[] = [];
		const broker: StepBroker = {
			async request(id, method, _options, toMachine) {
				calls.push(`request ${id} ${method}`);
				setTimeout(() => toMachine(Buffer.from("from board")), 10);
				return { baudrate: 460800 };
			},
			bytes(id, data) { calls.push(`bytes ${id} ${new TextDecoder().decode(data)}`); },
			async release(id) { calls.push(`release ${id}`); },
		};

		const answers: DriverMessage[] = [];
		const machine = new FakeMachine(async ({ start, next, send }) => {
			expect(start.input.flash).toEqual({ method: "serial", baudrate: 460800, erase: true, firmware: "abc" });
			send({ type: "request", id: 1, method: "serial", options: { baudrate: 460800 } });
			answers.push(await next());
			send({ type: "bytes", id: 1, data: Buffer.from("to board").toString("base64") });
			answers.push(await next());
			send({ type: "release", id: 1 });
			answers.push(await next());
			send({ type: "result", value: null });
			return 0;
		});

		await machine.flash(job, { method: "serial", baudrate: 460800, erase: true, firmware: "abc" }, broker, context().ctx);
		expect(calls).toEqual(["request 1 serial", "bytes 1 to board", "release 1"]);
		expect(answers[0]).toEqual({ id: 1, ok: true, connection: { baudrate: 460800 } });
		expect(answers[1]).toEqual({ type: "bytes", id: 1, data: Buffer.from("from board").toString("base64") });
		expect(answers[2]).toEqual({ id: 1, ok: true });
	});

	test("flash: a refusal reaches the step with its id", async () => {
		const broker: StepBroker = {
			async request() { throw Object.assign(new Error("COM7 is gone"), { id: "device_unavailable" }); },
			bytes() {},
			async release() {},
		};
		let answer: DriverMessage | undefined;
		const machine = new FakeMachine(async ({ next, send }) => {
			send({ type: "request", id: 1, method: "serial", options: {} });
			answer = await next();
			send({ type: "error", id: "device_unavailable", message: "COM7 is gone" });
			return 1;
		});

		await expect(machine.flash(job, { method: "serial", baudrate: 460800, erase: true, firmware: null }, broker, context().ctx)).rejects.toMatchObject({ id: "device_unavailable" });
		expect(answer).toEqual({ id: 1, ok: false, error: { id: "device_unavailable", message: "COM7 is gone" } });
	});

	test("compile: the modules come back as bytes, the errors by name", async () => {
		const machine = new FakeMachine(async ({ start, send }) => {
			expect(start.input.modules).toEqual([{ name: "components/a.py", source: "x = 1" }]);
			send({ type: "result", value: { mpy_cross: "hash", mpy: { "components/a.py": Buffer.from("M\x06").toString("base64") }, errors: { "components/b.py": "SyntaxError" } } });
			return 0;
		});
		const result = await machine.compile(job, [{ name: "components/a.py", source: "x = 1" }], context().ctx);
		expect(result.mpyCross).toBe("hash");
		expect(Buffer.from(result.mpy.get("components/a.py")!).toString("latin1")).toBe("M\x06");
		expect(result.errors.get("components/b.py")).toBe("SyntaxError");
	});

	test("a cancelled task doesn't start the step", async () => {
		const controller = new AbortController();
		controller.abort();
		let started = false;
		const machine = new FakeMachine(async () => { started = true; return 0; });
		await expect(machine.prepare(job, { ...context().ctx, signal: controller.signal })).rejects.toThrow();
		expect(started).toBe(false);
	});

});
