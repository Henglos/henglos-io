"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, emitToast, Input, Text } from "@henglosio/ui";
import { KeyRound, Loader2 } from "lucide-react";
import { changePassword } from "@shared/api";
import { LabeledField } from "@/shared/components/LabeledField.component";
import { isPasswordValid, PasswordRules } from "@/features/auth/components/PasswordRules.component";

/** Changing the password — for an account that signs in with one. */
export const ChangePasswordCard = () => {

	const [current, setCurrent] = useState("");
	const [next, setNext] = useState("");
	const [repeat, setRepeat] = useState("");

	const { mutate, isPending } = useMutation({
		mutationFn: changePassword,
		onSuccess: () => {
			setCurrent(""); setNext(""); setRepeat("");
			emitToast("success", "Password changed");
		},
		// A failure is a toast (shared/lib/http).
	});

	const mismatch = repeat.length > 0 && repeat !== next;
	const ready = current.length > 0 && isPasswordValid(next) && next === repeat && !isPending;

	return (

		<form
			className="flex flex-col gap-4 p-4 border border-line rounded-xl bg-panel"
			onSubmit={event => { event.preventDefault(); if (ready) mutate({ currentPassword: current, newPassword: next }); }}
		>

			<div className="flex flex-col gap-1">
				<Text variant="high" size="md">Password</Text>
				<Text variant="low" size="sm">The one you log in with, along with your email.</Text>
			</div>

			<div className="grid grid-cols-2 gap-4">
				<LabeledField label="Current password" htmlFor="current-password" className="col-span-2">
					<Input.Root>
						<Input.Field id="current-password" type="password" autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} required />
					</Input.Root>
				</LabeledField>
				<LabeledField label="New password" htmlFor="new-password">
					<Input.Root>
						<Input.Field id="new-password" type="password" autoComplete="new-password" value={next} onChange={event => setNext(event.target.value)} required />
					</Input.Root>
				</LabeledField>
				<LabeledField label="Repeat the new password" htmlFor="repeat-password">
					<Input.Root>
						<Input.Field id="repeat-password" type="password" autoComplete="new-password" value={repeat} onChange={event => setRepeat(event.target.value)} required />
					</Input.Root>
				</LabeledField>
			</div>

			{next && <PasswordRules password={next} />}
			{mismatch && <Text variant="dim" size="xs" className="text-danger">The two new passwords don&apos;t match.</Text>}

			<Button.Root type="submit" variant="primary" size="md" className="self-end" disabled={!ready}>
				<Button.Icon>{isPending ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}</Button.Icon>
				<Button.Label>Change password</Button.Label>
			</Button.Root>

		</form>

	);

};
