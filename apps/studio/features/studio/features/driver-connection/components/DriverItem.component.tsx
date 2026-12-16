import { DotStatus, Text, Tree } from "@henglosio/ui";
import clsx from "clsx";
import { Computer } from "lucide-react";
import type { ReactNode } from "react";

type DriverItemProps = {
	name: string;
	online: boolean;
	connected: boolean;
	/** Its icon — a machine's, by default. */
	icon?: ReactNode;
	/** A line on what it is, after its name. */
	hint?: string;
	onConnect: () => void;
}

export const DriverItem: React.FC<DriverItemProps> = ({ name, online, connected, icon, hint, onConnect }) => {

	return (

		<div className={clsx(
				"flex items-center gap-2 px-2 py-2 border-transparent hover:border-line-strong hover:bg-hover rounded-sm cursor-pointer",
				connected && "border-accent! hover:border-accent-hover!",
			)}
			onClick={onConnect}
		>

			<DotStatus status={online ? "success" : "disable"} />

			<Tree.Icon className="text-fg-muted ml-2">
				{icon ?? <Computer size={14} />}
			</Tree.Icon>

			<Text variant="dim" size="sm">{name}</Text>

			{hint && (
				<Text variant="low" size="xs" className="ml-auto truncate">{hint}</Text>
			)}

		</div>

	);

}
