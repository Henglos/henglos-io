import { describe, expect, it } from "vitest";
import { ERROR_OUTPUT, getActionOutputSchema, sourceName } from "./ActionOutputSchema.js";
import { StartActionSchema } from "../../../domain/value-objects/StartAction.js";

const base = (outputSchema?: { name: string; type: "integer" | "string" }[]) =>
	({ displayName: "Read", description: "", script: "read.py", outputSchema });

// The same paths through the board's http.path_name give these (checked against it).
const PATHS = ["main.temp", "items.0.name", "", "  ", "0.id", "Sensor-Temp (C)", "a..b__c", "_x_", "café.ação", "9"];
const PATH_NAMES = ["main_temp", "items_0_name", "document", "document", "_0_id", "sensor_temp_c", "a_b_c", "x", "caf_a_o", "_9"];

describe("getActionOutputSchema", () => {

	it("every action that can fall back publishes error — { code, message } — after its own", () => {
		expect(getActionOutputSchema({ base: base([{ name: "value", type: "integer" }]) }))
			.toEqual([{ name: "value", type: "integer" }, ERROR_OUTPUT]);
		expect(getActionOutputSchema({ base: base() })).toEqual([ERROR_OUTPUT]);
	});

	it("a manifest's own error gives way to it — never two", () => {
		const outputs = getActionOutputSchema({ base: base([{ name: "error", type: "string" }]) });
		expect(outputs).toEqual([ERROR_OUTPUT]);
	});

	it("a list config's rows are outputs of their own: the Name, or one from the path — the board's rule, once", () => {
		const action = {
			base: { ...base([{ name: "count", type: "integer" }]), dynamicOutputSchema: { property: "pick", nameField: "name", sourceField: "path" } },
			configurations: [{
				id: "c", base: { name: "pick", displayName: "Pick", description: "", type: "list", items: { object: { path: "string", name: "string" } } },
				value: [
					{ path: "main.temp", name: "" },           // from the path
					{ path: "order.id", name: "Order_ID" },
					{ path: "main.temp", name: "" },           // taken
					{ path: "x", name: "count" },              // the action's own
					{ path: "x", name: "2nd" },                // not a name
					{ path: "items.0.name" },
					{ path: "", name: "" },                    // the whole document
				],
			}],
		} as never;
		expect(getActionOutputSchema(action).map(output => [output.name, output.description])).toEqual([
			["count", undefined],
			["main_temp", "Pick: main.temp"],
			["order_id", "Pick: order.id"],
			["items_0_name", "Pick: items.0.name"],
			["document", "Pick"],
			["error", ERROR_OUTPUT.description],
		]);
	});

	it("a path's name is the board's (http.path_name)", () => {
		expect(PATHS.map(sourceName)).toEqual(PATH_NAMES);
	});

	it("triggers and Start have no Fallback: no error added", () => {
		expect(getActionOutputSchema({ base: base([{ name: "count", type: "integer" }]), kind: "trigger" }))
			.toEqual([{ name: "count", type: "integer" }]);
		expect(getActionOutputSchema({ base: StartActionSchema })).toEqual([]);
	});

});
