import { Button, Select, Text } from "@henglosio/ui";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { useState } from "react";
import { listPackageVersions } from "@shared/api";
import type { BasePackage } from "@shared/types/package.types";

type BoardCardProps = {
	/** The board's library entry. */
	packageId: string;
	name: string;
	description: string;
	author: string;
	// Undefined while the platform versions are still loading: no version is offered first yet.
	targetPlatform: string | undefined;
	disabled?: boolean;
	/** This board is the one picked. */
	selected?: boolean;
	onSelect: (pkg: BasePackage) => void;
};

/**
 * A board of the library, and its versions — the newest that builds against
 * the platform offered first; any other can be picked (the hosting checks it).
 */
export const BoardCard: React.FC<BoardCardProps> = ({
	packageId,
	name,
	description,
	author,
	targetPlatform,
	disabled,
	selected,
	onSelect,
}) => {

	const { data } = useQuery({
		queryKey: ["package-versions", packageId, targetPlatform],
		queryFn: () => listPackageVersions(packageId, targetPlatform),
		enabled: !!targetPlatform && !disabled,
		staleTime: 60_000,
	});
	const versions = data?.versions ?? [];

	// The version picked, or the one recommended for the platform.
	const [picked, setPicked] = useState<string>();
	const version = picked && versions.includes(picked) ? picked : data?.recommended ?? "";
	const [chosen, setChosen] = useState<string>();

	const handleSelect = () => {
		if (!version) return;
		setChosen(version);
		onSelect({ id: packageId, name, version });
	};

	return (
		<div
			className={clsx(
				"flex flex-col items-start gap-2 h-fit select-none",
				disabled && "opacity-40 pointer-events-none"
			)}
		>
			<div className="flex gap-2 items-center justify-between w-full">
				<div className="flex items-center gap-2">
					<span className="text-fg text-sm font-medium">
						{name}
					</span>
				</div>
				<span className="text-fg-muted text-sm font-mono">
					@{author}
				</span>
			</div>

			<p className="text-fg-secondary text-xs font-mono leading-4">
				{description}
			</p>

			{data && !data.recommended && (
				<Text variant="low" size="xs">No version of it builds against platform {targetPlatform}.</Text>
			)}

			{!disabled && (
				<div
					className="flex items-center gap-2"
					onClick={(e) => e.stopPropagation()}
				>
					<Select.Root value={version} onValueChange={setPicked}>
						<Select.Trigger placeholder="version" />
						<Select.Content>
							{versions.map((v) => (
								<Select.Item key={v} value={v}>
									<Text>{v}{v === data?.recommended ? " · recommended" : ""}</Text>
								</Select.Item>
							))}
						</Select.Content>
					</Select.Root>

					{!(selected && chosen === version) ? (
						<Button.Root
							variant="primary"
							size="md"
							disabled={!version}
							onClick={handleSelect}
						>
							<Button.Label>Select</Button.Label>
						</Button.Root>
					) : (

						<Text size="md" className="text-accent-fg">Selected</Text>

					)
				}
				</div>
			)}
		</div>
	);
};
