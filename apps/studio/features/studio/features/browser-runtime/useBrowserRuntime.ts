import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { BrowserStepAtom } from "./browserStep";
import { holdBoard } from "./browserBoard";
import { useCallback, useMemo } from "react";
import type { TaskEvent } from "@henglosio/shared";
import { WorkflowAtom } from "../../store/workflow.store";
import { ActiveTaskAtom, ActiveTaskIdAtom, ActiveTaskSinceAtom, TaskEventsAtom } from "../../store/logs.store";
import { compileInBrowser, lastBrowserBuild } from "./browserCompile";
import { flashInBrowser, type UserStep } from "./browserFlash";
import { recordInBrowser } from "./browserRecord";
import { isBrowserTask, runBrowserTask, type BrowserTaskSink } from "./browserTask";
import { driveAccessSupported, webSerialSupported } from "./webSerial";

/**
 * Compile, Flash and Play run by the studio itself, in the browser — for a board
 * whose package says how (its manifest's `browser`): no driver, no build
 * machine. Their events go to the Logs panel like a driver's task's.
 *
 * `available`: the workflow's board can; `unsupported`: why this browser can't
 * flash (no Web Serial…), null when it can.
 */
export function useBrowserRuntime() {

	const workflow = useAtomValue(WorkflowAtom);
	const setTaskId = useSetAtom(ActiveTaskIdAtom);
	const setEvents = useSetAtom(TaskEventsAtom);
	const [activeTask, setActiveTask] = useAtom(ActiveTaskAtom);
	const setSince = useSetAtom(ActiveTaskSinceAtom);
	const [step, setStep] = useAtom(BrowserStepAtom);

	const board = workflow?.data.board.base.browser ?? null;

	const sink = useMemo<BrowserTaskSink>(() => ({
		start: (taskId, type) => {
			setEvents([]);
			setSince(Date.now());
			setActiveTask({ id: taskId, type, status: "running" });
			setTaskId(taskId);
		},
		event: (event: TaskEvent) => {
			setEvents(prev => [...prev, event]);
			if (event.kind === "status") setActiveTask(prev => prev && prev.id === event.taskId ? { ...prev, status: event.status } : prev);
		},
	}), [setEvents, setSince, setActiveTask, setTaskId]);

	const compile = useCallback(async () => {
		if (!workflow || !board) return;
		await runBrowserTask("compile", sink, ctx => compileInBrowser(workflow.id, board, ctx)).catch(() => {});
	}, [workflow, board, sink]);

	// A Flash compiles first unless this page just did — it takes seconds, and
	// the board then gets the runtime of the platform as it is now.
	const flash = useCallback(async (port: SerialPort | null) => {
		if (!workflow || !board) return;
		await runBrowserTask("flash", sink, async ctx => {
			// What only the user can do: a button next to Flash (BrowserStepAtom), its why in the log.
			const ask: UserStep = (step) => new Promise((resolve, reject) => {
				const onAbort = () => { setStep(null); reject(ctx.signal.reason); };
				if (ctx.signal.aborted) return onAbort();
				ctx.signal.addEventListener("abort", onAbort, { once: true });
				ctx.info(`${step.hint} → ${step.label}`);
				setStep({
					label: step.label,
					hint: step.hint,
					// The click is the gesture the browser wants: act() runs inside it.
					run: () => {
						setStep(null);
						ctx.signal.removeEventListener("abort", onAbort);
						step.act().then(resolve, reject);
					},
				});
			});

			// The board held while it's flashed: its REPL or a file operation waits.
			const release = port ? holdBoard(port, "a flash") : null;
			try {
				const build = lastBrowserBuild(workflow.id, board.micropython) ?? await compileInBrowser(workflow.id, board, ctx);
				await flashInBrowser({ workflowId: workflow.id, board, build, port, ask }, ctx);
				ctx.info("The board runs the runtime now — press Play to send it the workflow.");
			} finally {
				release?.();
				setStep(null);
			}
		}).catch(() => {});
	}, [workflow, board, sink, setStep]);

	// Play: the workflow stored on the board, to play on its own — what a
	// driver's record task does, over Web Serial.
	const record = useCallback(async (port: SerialPort) => {
		if (!workflow || !board) return;
		await runBrowserTask("record", sink, async ctx => {
			const release = holdBoard(port, "a Play");
			try {
				await recordInBrowser({ workflowId: workflow.id, board, port }, ctx);
			} finally {
				release();
			}
		}).catch(() => {});
	}, [workflow, board, sink]);

	const unsupported = !webSerialSupported()
		? "Flashing from the browser needs Web Serial — Chrome or Edge, on HTTPS or localhost."
		: board?.flash.tool === "uf2" && !driveAccessSupported()
			? "Writing a UF2 drive from the browser needs Chrome or Edge."
			: null;

	// A compile or flash of this page under way: another waits for it to end.
	const running = !!activeTask && isBrowserTask(activeTask.id) && activeTask.status === "running";

	return { board, available: !!board, unsupported, compile, flash, record, step, running };

}
