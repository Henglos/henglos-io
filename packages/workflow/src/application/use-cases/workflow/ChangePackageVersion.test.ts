import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { IWorkflowRuntime } from "../../../domain/entities/IWorkflow.runtime.js";
import type { IComponentSchema } from "../../../domain/entities/IComponent.schema.js";
import type { IBoardSchema } from "../../../domain/entities/IBoard.schema.js";
import { CreateWorkflow } from "./CreateWorkflow.use-case.js";
import { AddComponentToWorkflow } from "./AddComponent.use-case.js";
import { AddActionToWorkflowComponent } from "./AddActionToComponent.use-case.js";
import { ChangePackageVersion } from "./ChangePackageVersion.use-case.js";
import { readWorkflowDoc, reconcileWorkflowDoc } from "../../../collab/WorkflowDoc.js";

const action = (displayName: string) => ({ displayName, description: "", script: `${displayName.toLowerCase()}.py`, configurations: [] });

const LedV1: IComponentSchema = { displayName: "Led", description: "", actions: [action("Write"), action("Blink")] };
const LedV2: IComponentSchema = { displayName: "Led", description: "v2", actions: [action("Write"), action("Fade")] };

const board = (configurations: IBoardSchema["configurations"]): IBoardSchema =>
	({ name: "esp32", description: "", pins: [{ gpio: 2, type: ["digital_out"] }], connection: { type: "serial" }, configurations }) as unknown as IBoardSchema;

const config = (displayName: string, defaultValue: string) => ({ displayName, description: "", type: "string", defaultValue }) as never;

const base = () => new CreateWorkflow().execute("wf", "", board([config("Name", "a"), config("Gone", "x")]), "board-pkg", "1.0.0");

describe("package versions in a workflow", () => {

	it("a new workflow and component carry the version they were made at", () => {
		const added = new AddComponentToWorkflow().execute(base(), LedV1, "led-pkg", "1.0.0");
		expect(added.workflow.board.version).toBe("1.0.0");
		expect(added.component.version).toBe("1.0.0");
	});

	it("moves every component of a package to another version — aliases and nodes stay, a node whose action is gone goes", () => {
		let workflow: IWorkflowRuntime = base();
		const first = new AddComponentToWorkflow().execute(workflow, LedV1, "led-pkg", "1.0.0");
		const second = new AddComponentToWorkflow().execute(first.workflow, LedV1, "led-pkg", "1.0.0");
		workflow = second.workflow;
		const add = (componentId: string, name: string) => {
			const result = new AddActionToWorkflowComponent().execute(workflow, componentId, action(name));
			workflow = result.workflow;
			return result.action!;
		};
		const write = add(first.component.id, "Write");
		add(first.component.id, "Blink");

		const moved = new ChangePackageVersion().execute(workflow, "led-pkg", "2.0.0", LedV2);

		expect(moved.components.map(c => [c.alias, c.version, c.base.description])).toEqual([
			["Led", "2.0.0", "v2"],
			["Led 2", "2.0.0", "v2"],
		]);
		expect(moved.components[0]!.actions.map(a => a.id)).toEqual([write.id]);
	});

	it("moves the board — a config still there keeps its value, a new one starts at its default", () => {
		const workflow = base();
		const named = { ...workflow, board: { ...workflow.board, configurations: workflow.board.configurations.map(c => c.base.displayName === "Name" ? { ...c, value: "kept" } : c) } };

		const moved = new ChangePackageVersion().execute(named, "board-pkg", "2.0.0", board([config("Name", "a"), config("New", "n")]));

		expect(moved.board.version).toBe("2.0.0");
		expect(moved.board.configurations.map(c => [c.base.displayName, c.value])).toEqual([["Name", "kept"], ["New", "n"]]);
	});

	it("the collaborative doc keeps the versions", () => {
		const workflow = new AddComponentToWorkflow().execute(base(), LedV1, "led-pkg", "1.2.0").workflow;
		const doc = new Y.Doc();
		reconcileWorkflowDoc(doc, workflow);
		const read = readWorkflowDoc(doc);
		expect(read.board.version).toBe("1.0.0");
		expect(read.components.find(c => c.packageId === "led-pkg")?.version).toBe("1.2.0");
	});

});
