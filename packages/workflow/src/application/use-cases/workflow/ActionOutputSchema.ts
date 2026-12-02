import type { IActionRuntime } from "../../../domain/entities/IAction.runtime.js";
import type { IKSchema } from "../../../domain/schemas/ISchema.schema.js";

/** What every Fallback publishes — see ERROR_OUTPUT. */
export const ERROR_OUTPUT_NAME = "error";

// Every Fallback says why: the board publishes "error" — { code, message } —
// with it (the action's own, through the sdk's fail(), or the runtime's:
// "failed", "exception", "conversion"). A code to branch on, a message for
// people.
export const ERROR_OUTPUT: IKSchema = {
	name: ERROR_OUTPUT_NAME,
	type: { object: { code: "string", message: "string" } },
	description: "Why it went out Fallback — code (to compare in a Switch) and message (to show).",
};

type OutputSource = Pick<IActionRuntime, "base" | "kind"> & Partial<Pick<IActionRuntime, "configurations">>;

// The values an action publishes: its manifest's outputSchema, one per row of
// its dynamicOutputSchema's list (Read JSON's Fields), and — on every action
// that has a Fallback (all but triggers and Start) — the error above. Derived
// on read like the Fallback output itself (getActionOutputs), so workflows
// saved before have them too, and the rows' outputs follow the rows as they're
// edited. Everything that lists an action's outputs (binding, the inspector,
// decoding a response) should read this, not base.outputSchema. A manifest's
// own "error" gives way to it (it's the same value). Start can't fail: none.
export function getActionOutputSchema(action: OutputSource): IKSchema[] {
	const declared = action.base.outputSchema ?? [];
	const own = action.kind === "trigger" || isStart(action) ? declared : declared.filter(output => output.name !== ERROR_OUTPUT_NAME);
	const taken = new Set([...own.map(output => output.name.toLowerCase()), ERROR_OUTPUT_NAME]);
	const dynamic = rowOutputs(action, taken);
	if (action.kind === "trigger" || isStart(action)) return [...own, ...dynamic];
	return [...own, ...dynamic, ERROR_OUTPUT];
}

// A row's name as an output: the board's rule (http.fields) — letters, digits
// and _, not starting with a digit; lowercased.
const OUTPUT_NAME = /^[a-z_][a-z0-9_]*$/;

/** The outputs of `action`'s dynamicOutputSchema rows — none without one, or while the list is bound. */
function rowOutputs(action: OutputSource, taken: Set<string>): IKSchema[] {
	const spec = action.base.dynamicOutputSchema;
	if (!spec || !action.configurations) return [];
	const config = action.configurations.find(found => found.base.name === spec.property || found.base.displayName === spec.property);
	if (!config || config.binding) return [];
	const rows = config.value ?? config.base.defaultValue;
	if (!Array.isArray(rows)) return [];

	const outputs: IKSchema[] = [];
	for (const row of rows) {
		if (!row || typeof row !== "object") continue;
		const raw = (row as Record<string, unknown>)[spec.nameField];
		const given = typeof raw === "string" ? raw.trim().toLowerCase() : "";
		const sourceRaw = spec.sourceField ? (row as Record<string, unknown>)[spec.sourceField] : undefined;
		const source = typeof sourceRaw === "string" ? sourceRaw.trim() : "";
		// No name: one from where the value comes from, when the spec says where.
		const name = given || (spec.sourceField ? sourceName(source) : "");
		if (!OUTPUT_NAME.test(name) || taken.has(name)) continue;
		taken.add(name);
		outputs.push({
			name,
			type: "any",
			description: source ? `${config.base.displayName}: ${source}` : config.base.displayName,
		});
	}
	return outputs;
}

/**
 * The output name a row without one gets from its source — the board's rule
 * (http.path_name): what isn't a letter or a digit as _, runs of _ as one,
 * none at the ends; "main.temp" → main_temp, "items.0.name" → items_0_name,
 * "" → document; one starting with a digit gets a _ first.
 */
export function sourceName(source: string): string {
	const out = [...source.trim().toLowerCase()].map(char => /[a-z0-9_]/.test(char) ? char : "_").join("")
		.split("_").filter(Boolean).join("_");
	if (!out) return "document";
	return /^[0-9]/.test(out) ? `_${out}` : out;
}

// The workflow's Start (StartActionSchema): no script, its one output "start".
const isStart = (action: Pick<IActionRuntime, "base">) =>
	!action.base.script && action.base.outputs?.length === 1 && action.base.outputs[0]?.id === "start";
