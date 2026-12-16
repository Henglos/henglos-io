"use client";

import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Avatar, Button, Skeleton, Text } from "@henglosio/ui";
import { LogOut, Trash2 } from "lucide-react";
import { ActivityBar } from "@/shared/components/ActiveBar.component";
import { getAccount, logoutUser } from "@shared/api";
import { initialsOf } from "@shared/lib/initials";
import { ChangePasswordCard } from "./components/ChangePasswordCard.component";
import { DeleteAccountDialog } from "./components/DeleteAccountDialog.component";

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
	<div className="flex items-center gap-4 px-4 py-3">
		<Text variant="low" size="sm" className="w-32 shrink-0">{label}</Text>
		<div className="min-w-0 flex-1">{children}</div>
	</div>
);

/**
 * The signed-in account: who it is, and the way out. What it can change
 * follows how it signs in — with a password, it changes it here; through a
 * provider (Clerk), there's none here to change. Either may be deleted.
 */
export const AccountFeature = () => {

	const queryClient = useQueryClient();
	const { data: account, isLoading } = useQuery({ queryKey: ["account"], queryFn: getAccount });
	const [deleting, setDeleting] = useState(false);

	const logout = () => {
		logoutUser();
		queryClient.clear();
		// A full load, so nothing of this session stays in memory.
		window.location.href = "/auth";
	};

	return (

		<main className="flex w-full h-full bg-canvas overflow-hidden">

			<ActivityBar />

			<section className="w-full flex flex-col flex-1 min-h-0">

				<div className="flex justify-center w-full flex-1 min-h-0 overflow-y-auto">

					<div className="w-3xl h-fit flex flex-col gap-6 p-6">

						<div className="flex items-end gap-4 pt-6">
							<div className="flex flex-col gap-1">
								<Text variant="high" size="xl" font="sans" className="font-bold">Account</Text>
								<Text variant="low" size="sm">The account you&apos;re signed in with on this hosting.</Text>
							</div>
							<Button.Root variant="surface" size="md" className="ml-auto" onClick={logout}>
								<Button.Icon><LogOut size={16} /></Button.Icon>
								<Button.Label>Log out</Button.Label>
							</Button.Root>
						</div>

						<div className="flex items-center gap-4 p-4 border border-line rounded-xl bg-panel">
							<Avatar.Root size="lg">
								<Avatar.Fallback>{account ? initialsOf(account.username) : ""}</Avatar.Fallback>
								<Avatar.Image src={account?.avatarUrl} />
							</Avatar.Root>
							<div className="flex flex-col min-w-0 gap-1">
								{isLoading || !account ? (
									<>
										<Skeleton className="h-4 w-40 rounded" />
										<Skeleton className="h-3 w-56 rounded" />
									</>
								) : (
									<>
										<Text variant="high" size="md" className="truncate">{account.username}</Text>
										<Text variant="low" size="sm" className="truncate">{account.email}</Text>
									</>
								)}
							</div>
						</div>

						<div className="flex flex-col border border-line rounded-xl bg-panel overflow-hidden divide-y divide-line">
							<Row label="Username">
								{account ? <Text variant="high" size="sm" className="truncate">{account.username}</Text> : <Skeleton className="h-4 w-40 rounded" />}
							</Row>
							<Row label="Email">
								{account ? <Text variant="high" size="sm" className="truncate">{account.email}</Text> : <Skeleton className="h-4 w-56 rounded" />}
							</Row>
							<Row label="Signs in with">
								{account
									? <Text variant="high" size="sm">{account.hasPassword ? "Email and password" : "A sign-in provider (Google, GitHub…)"}</Text>
									: <Skeleton className="h-4 w-48 rounded" />}
							</Row>
							<Row label="Account ID">
								{account ? <Text variant="low" size="sm" className="truncate font-mono select-all">{account.id}</Text> : <Skeleton className="h-4 w-64 rounded" />}
							</Row>
						</div>

						{account?.hasPassword && <ChangePasswordCard />}

						{account && (
							<div className="flex items-center gap-4 p-4 border border-danger/40 rounded-xl bg-panel">
								<div className="flex flex-col gap-1 flex-1 min-w-0">
									<Text variant="high" size="md">Delete account</Text>
									<Text variant="low" size="sm">Your workflows, library, paired drivers and credentials go with it — for good.</Text>
								</div>
								<Button.Root variant="destructive" size="md" onClick={() => setDeleting(true)}>
									<Button.Icon><Trash2 size={16} /></Button.Icon>
									<Button.Label>Delete account</Button.Label>
								</Button.Root>
							</div>
						)}

					</div>

				</div>

			</section>

			{account && <DeleteAccountDialog account={account} open={deleting} onClose={() => setDeleting(false)} onDeleted={logout} />}

		</main>

	);

};
