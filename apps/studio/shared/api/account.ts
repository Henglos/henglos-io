import type { AccountOut, ChangePasswordIn, DeleteAccountIn } from "@henglosio/shared";
import { http } from "@shared/lib/http";

export const getAccount = async (): Promise<AccountOut> => {
	const { data } = await http.get<AccountOut>("/accounts");
	return data;
};

/** A new password, given the current one — accounts with a password only. */
export const changePassword = async (payload: ChangePasswordIn): Promise<void> => {
	await http.patch("/accounts/password", payload);
};

/** Deletes the account and everything of theirs: confirmed with the password, or (no password) the email. */
export const deleteAccount = async (confirmation: DeleteAccountIn): Promise<void> => {
	await http.delete("/accounts", { data: confirmation });
};
