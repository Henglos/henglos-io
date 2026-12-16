import type { TaskEvent, TaskLogStream, TaskType } from "@henglosio/shared";

/** A task that runs in this page, not on a driver: its id starts with this — useTaskStream doesn't subscribe to it. */
export const BROWSER_TASK_PREFIX = "browser:";

export const isBrowserTask = (taskId: string | null | undefined): boolean => !!taskId?.startsWith(BROWSER_TASK_PREFIX);

// The browser tasks running, by id: what Stop aborts.
const running = new Map<string, AbortController>();

/** Stops browser task `taskId`: what it awaits is abandoned, and it ends as cancelled. */
export const cancelBrowserTask = (taskId: string): boolean => {
	const abort = running.get(taskId);
	abort?.abort(new Error("Cancelled."));
	return !!abort;
};

/** What a browser task reports to — the driver's TaskContext, in the page. */
export type BrowserTaskContext = {
	signal: AbortSignal;
	info(line: string): void;
	log(stream: TaskLogStream, line: string): void;
	progress(phase: string, pct?: number): void;
};

// An event without what the task adds (its id, its seq) — one of each kind.
type EventBody = TaskEvent extends infer E ? E extends TaskEvent ? Omit<E, "taskId" | "seq"> : never : never;

/** Where a task's events go: the Logs panel's store. */
export type BrowserTaskSink = {
	start(taskId: string, type: TaskType): void;
	event(event: TaskEvent): void;
};

/**
 * Runs `work` as a task of type `type`: its lines, progress and result as the
 * TaskEvents a driver's task streams, so the Logs panel shows it the same way.
 * Resolves to `work`'s value; rejects with its error, once reported.
 */
export async function runBrowserTask<T>(
	type: TaskType,
	sink: BrowserTaskSink,
	work: (ctx: BrowserTaskContext) => Promise<T>,
	abort = new AbortController(),
): Promise<T> {
	const taskId = `${BROWSER_TASK_PREFIX}${crypto.randomUUID()}`;
	let seq = 0;
	const emit = (event: EventBody) => sink.event({ ...event, taskId, seq: seq++ } as TaskEvent);
	const line = (stream: TaskLogStream, text: string) => {
		for (const part of text.replace(/\r?\n$/, "").split(/\r?\n/)) {
			emit({ kind: "log", stream, line: part, ts: new Date().toISOString() });
		}
	};

	running.set(taskId, abort);
	sink.start(taskId, type);
	emit({ kind: "status", status: "running" });

	const ctx: BrowserTaskContext = {
		signal: abort.signal,
		info: (text) => line("info", text),
		log: (stream, text) => line(stream, text),
		progress: (phase, pct) => emit({ kind: "progress", phase, ...(pct !== undefined ? { pct } : {}) }),
	};

	try {
		const value = await work(ctx);
		emit({ kind: "status", status: "succeeded" });
		emit({ kind: "result", ok: true });
		return value;
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		const cancelled = abort.signal.aborted;
		line("stderr", message);
		emit({ kind: "status", status: cancelled ? "cancelled" : "failed" });
		emit({ kind: "result", ok: false, error: message });
		throw err;
	} finally {
		running.delete(taskId);
	}
}
