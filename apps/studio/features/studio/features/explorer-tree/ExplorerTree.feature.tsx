import { WorkflowAtom } from "@/features/studio/store/workflow.store";
import { PendingAddActionAtom } from "@/features/studio/store/canvas.store";
import { Button, Input, Skeleton, Text, Tree } from "@henglosio/ui";
import { useAtomValue, useSetAtom } from "jotai";
import { useState } from "react";
import { Plus, Search } from "lucide-react";
import { ActionTreeItem } from "./components/ActionItemTree.component";
import { ExplorerAddActionStore } from "./components/ExplorerAddActionStore.component";
import { useTreeSelection } from "./hooks/useTreeSelection.hook";

export const ExplorerTree = () => {

	const workflow = useAtomValue(WorkflowAtom);
	const { isActionSelected } = useTreeSelection();
	const setPendingAddAction = useSetAtom(PendingAddActionAtom);

	const openAddAction = (e: React.MouseEvent) => {
		setPendingAddAction({ screenPosition: { x: e.clientX, y: e.clientY } });
	};

	const [query, setQuery] = useState("");

	const all = workflow
		? [...workflow.data.board.actions, ...workflow.data.components.flatMap(component => component.actions)]
		: [];
	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const actions = all.filter(action => {
		const text = `${action.alias} ${action.base.displayName}`.toLowerCase();
		return words.every(word => text.includes(word));
	});

	return (

		<div className="flex flex-col flex-1 min-h-0">

			<div className="p-2 h-8 flex items-center justify-between">
				<Text className="select-none" variant="low" size="xs" font="sans">Explorer</Text>
				<Button.Root variant="ghost" onClick={openAddAction}>
					<Button.Icon>
						<Plus size={12}/>
					</Button.Icon>
				</Button.Root>
			</div>

			<div className="px-2">
				<Input.Root>
					<Input.Icon>
						<Search size={14} />
					</Input.Icon>
					<Input.Field
						placeholder="Search..."
						value={query}
						onChange={e => setQuery(e.target.value)}
						onKeyDown={e => { if (e.key === "Escape") setQuery(""); }}
					/>
				</Input.Root>
			</div>

			<Tree.Root className="w-full flex-1 min-h-0 mt-2 overflow-y-auto">

				{
					!workflow ? (
						<Skeleton />
					) : actions.length === 0 && words.length > 0 ? (
						<Text variant="low" size="xs" className="px-3 py-2 select-none">No action matches &ldquo;{query.trim()}&rdquo;</Text>
					) : (
						actions.map(action => (
							<ActionTreeItem key={action.id} selected={isActionSelected(action.id)} data={action} />
						))
					)
				}

			</Tree.Root>

			<ExplorerAddActionStore />

		</div>

	);

}
