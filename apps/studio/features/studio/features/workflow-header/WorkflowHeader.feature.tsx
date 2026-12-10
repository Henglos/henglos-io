import { useState } from "react";
import { useAtom, useAtomValue } from "jotai";
import { Button, DotStatus, Text } from "@henglosio/ui";
import { Settings } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { updateWorkflow } from "@shared/api";
import { WorkflowAtom, WorkflowStatusAtom } from "@/features/studio/store/workflow.store";
import { PlatformWindow } from "./PlatformWindow.component";

export const WorkflowHeader = () => {

	const [workflow, setWorkflow] = useAtom(WorkflowAtom);
	const workflowStatus = useAtomValue(WorkflowStatusAtom);
	const [platformOpen, setPlatformOpen] = useState(false);

	const queryClient = useQueryClient();

	// The name isn't part of the workflow's data (what autosave sends) — it goes
	// to the hosting itself as a metadata patch, like the hub's Edit does.
	const rename = async (value: string) => {
		const name = value.trim();
		if (!workflow || !name || name === workflow.name) return;
		const previous = workflow.name;
		setWorkflow(current => current && { ...current, name });
		try {
			await updateWorkflow(workflow.id, { patch: [{ op: "update:metadata", path: "", name }] });
			void queryClient.invalidateQueries({ queryKey: ["workflows"] });
		} catch {
			// The http interceptor's toast says why — the old name comes back.
			setWorkflow(current => current && { ...current, name: previous });
		}
	};

	return (

		<div className="flex flex-col h-fit py-4">

			<div className="flex gap-2 items-center px-4">
				<Text value={workflow?.name ?? ""} onChange={rename} placeholder="Workflow name…" variant="high" size="sm" font="mono" editable dbClick className="mr-auto" />
				{/* Platform version and limits — what gets compiled onto the board. */}
				<Button.Root variant="ghost" className="p-2!" onClick={() => setPlatformOpen(true)} disabled={!workflow} title="Workflow settings — board and platform">
					<Button.Icon>
						<Settings size={12} />
					</Button.Icon>
				</Button.Root>
				<DotStatus status={workflowStatus?.saved ? "success" : "disable"} />
			</div>

			{platformOpen && <PlatformWindow onClose={() => setPlatformOpen(false)} />}

		</div>

	);

}
