"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, Dialog, Input, Text } from "@henglosio/ui";
import { Loader2, Trash2, X } from "lucide-react";
import type { AccountOut } from "@henglosio/shared";
import { deleteAccount } from "@shared/api";
import { LabeledField } from "@/shared/components/LabeledField.component";

type Props = { account: AccountOut; open: boolean; onClose: () => void; onDeleted: () => void };

/**
 * Deleting the account, confirmed the way it signs in: its password — or, for
 * one made through a provider (no password its owner knows), its email.
 */
export const DeleteAccountDialog = ({ account, open, onClose, onDeleted }: Props) => {

	const [value, setValue] = useState("");
	const withPassword = account.hasPassword;

	const { mutate, isPending } = useMutation({
		mutationFn: deleteAccount,
		onSuccess: onDeleted,
		// A failure is a toast (shared/lib/http).
	});

	const close = () => { setValue(""); onClose(); };
	const ready = (withPassword ? value.length > 0 : value.trim().toLowerCase() === account.email.toLowerCase()) && !isPending;
	const submit = () => { if (ready) mutate(withPassword ? { password: value } : { email: value }); };

	return (
		<Dialog.Root open={open} onOpenChange={next => { if (!next) close(); }}>
			<Dialog.Overlay />
			{open && (
				<Dialog.Content
					className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col w-md max-w-[calc(100vw-2rem)] border border-line-strong rounded-lg overflow-hidden bg-raised"
					onEscapeKeyDown={close}
					onInteractOutside={close}
				>
					<div className="flex items-center justify-between px-4 py-4 border-b border-line">
						<Dialog.Title>Delete your account?</Dialog.Title>
						<Dialog.Close asChild>
							<Button.Root size="md" variant="ghost" onClick={close}>
								<Button.Icon><X size={14} /></Button.Icon>
							</Button.Root>
						</Dialog.Close>
					</div>

					<form className="flex flex-col gap-4 p-4" onSubmit={event => { event.preventDefault(); submit(); }}>
						<Text variant="low" size="sm">
							Your workflows, library, paired drivers and credentials go with it. This can&apos;t be undone.
						</Text>
						<LabeledField
							htmlFor="delete-confirmation"
							label={withPassword ? "Your password, to confirm" : <>Type <span className="font-mono text-fg break-all">{account.email}</span> to confirm</>}
						>
							<Input.Root>
								<Input.Field
									id="delete-confirmation"
									type={withPassword ? "password" : "text"}
									autoComplete={withPassword ? "current-password" : "off"}
									value={value}
									onChange={event => setValue(event.target.value)}
									autoFocus
								/>
							</Input.Root>
						</LabeledField>
					</form>

					<div className="flex items-center justify-end gap-2 px-4 py-4 border-t border-line">
						<Button.Root variant="ghost" onClick={close}>
							<Button.Label>Cancel</Button.Label>
						</Button.Root>
						<Button.Root variant="destructive" onClick={submit} disabled={!ready}>
							<Button.Icon>{isPending ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}</Button.Icon>
							<Button.Label>Delete account</Button.Label>
						</Button.Root>
					</div>
				</Dialog.Content>
			)}
		</Dialog.Root>
	);

};
