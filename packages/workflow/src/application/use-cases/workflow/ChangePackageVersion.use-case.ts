import type { IWorkflowRuntime } from "../../../domain/entities/IWorkflow.runtime.js";
import type { IBoardRuntime } from "../../../domain/entities/IBoard.runtime.js";
import type { IBoardSchema } from "../../../domain/entities/IBoard.schema.js";
import type { IComponentRuntime } from "../../../domain/entities/IComponent.runtime.js";
import type { IComponentSchema } from "../../../domain/entities/IComponent.schema.js";
import type { IConfigurationRuntime } from "../../../domain/entities/IConfiguration.runtime.js";
import type { IConfigurationSchema } from "../../../domain/entities/IConfiguration.schema.js";
import { CreateConfiguration } from "../configurations/CreateConfiguration.js";
import { findNodeSchema } from "./AddActionToComponent.use-case.js";
import { RemoveActionFromWorkflowComponent } from "./RemoveActionFromComponent.use-case.js";

// A config's key across versions: its name, else its display name.
const configKey = (config: IConfigurationSchema) => config.name ?? config.displayName;

/**
 * Moves the workflow's board, or every component of a package, to another
 * version of its package — `schema` is that version's.
 *
 * The board: its configs follow the new schema (a value set before is kept
 * when the config is still there, by name); its connection and nodes stay.
 * A component: aliases and nodes stay — a node whose action the version no
 * longer has goes, with its wires.
 */
export class ChangePackageVersion {
	private createConfiguration = new CreateConfiguration();
	private removeAction = new RemoveActionFromWorkflowComponent();

	execute(workflow: IWorkflowRuntime, packageId: string, version: string, schema: IBoardSchema | IComponentSchema): IWorkflowRuntime {

		if (workflow.board.packageId === packageId) {
			return { ...workflow, board: this.rebaseBoard(workflow.board, schema as IBoardSchema, version) };
		}

		let next = workflow;
		for (const component of workflow.components.filter(c => c.packageId === packageId)) {
			const rebased: IComponentRuntime = { ...component, version, base: schema as IComponentSchema };
			next = { ...next, components: next.components.map(c => c.id === component.id ? rebased : c) };
			for (const action of component.actions) {
				if (!findNodeSchema(rebased, action.base.displayName)) next = this.removeAction.execute(next, component.id, action.id).workflow;
			}
		}
		return next;

	}

	private rebaseBoard(board: IBoardRuntime, schema: IBoardSchema, version: string): IBoardRuntime {
		const previous = new Map(board.configurations.map(config => [configKey(config.base), config]));
		const configurations: IConfigurationRuntime[] = (schema.configurations ?? []).map(base => {
			const kept = previous.get(configKey(base));
			return kept && kept.base.type === base.type ? { ...kept, base } : this.createConfiguration.execute(base);
		});
		return { ...board, version, base: schema, configurations };
	}
}
