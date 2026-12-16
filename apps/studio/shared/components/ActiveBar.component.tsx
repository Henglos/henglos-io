"use client";
import { Avatar, Button } from "@henglosio/ui";
import { Computer, KeyRound, LayoutGrid, Package, ScrollText } from "lucide-react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { getAccount } from "@shared/api";
import { initialsOf } from "@shared/lib/initials";

const DOCS_URL = "https://docs.henglos.com/henglos-io";

export const ActivityBar = () => {

	const { data: account } = useQuery({ queryKey: ["account"], queryFn: getAccount, staleTime: 5 * 60_000 });

	return (

		<nav className="flex flex-col gap-6 items-center w-12 h-full p-2 bg-chrome border-r border-line">

			<Link href={"/hub"}>
				<Button.Root variant="cursor" size="lg">
					<Button.Icon>
						<img src="/logo.svg" className="size-6 aspect-square "/>
					</Button.Icon>
				</Button.Root>
			</Link>

			<div className="flex flex-col gap-2">

				<Link href={"/hub"}>
					<Button.Root variant="ghost" size="lg">
						<Button.Icon>
							<LayoutGrid size={16}/>
						</Button.Icon>
					</Button.Root>
				</Link>

				<Link href={"/drivers"}>
					<Button.Root variant="ghost" size="lg">
						<Button.Icon>
							<Computer size={16}/>
						</Button.Icon>
					</Button.Root>
				</Link>

				<Link href={"/library"}>
					<Button.Root variant="ghost" size="lg">
						<Button.Icon>
							<Package size={16}/>
						</Button.Icon>
					</Button.Root>
				</Link>

				<Link href={"/credentials"} title="Credentials">
					<Button.Root variant="ghost" size="lg">
						<Button.Icon>
							<KeyRound size={16}/>
						</Button.Icon>
					</Button.Root>
				</Link>

			</div>

			<div className="flex flex-col gap-2 mt-auto">

				{/* The docs live outside the studio — opened in a new tab, so the workflow stays open. */}
				<a href={DOCS_URL} target="_blank" rel="noopener noreferrer" title="Documentation">
					<Button.Root variant="ghost" size="lg">
						<Button.Icon>
							<ScrollText size={16} />
						</Button.Icon>
					</Button.Root>
				</a>

				<Link href={"/account"} title={account ? `${account.username} — account` : "Account"} className="flex justify-center pt-1">
					<Avatar.Root size="sm" className="cursor-pointer hover:border-line transition-colors">
						<Avatar.Fallback className="text-[10px]">{account ? initialsOf(account.username) : ""}</Avatar.Fallback>
						<Avatar.Image src={account?.avatarUrl} />
					</Avatar.Root>
				</Link>

			</div>

		</nav>

	);

}
