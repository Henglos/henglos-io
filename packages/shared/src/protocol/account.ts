import zod from "zod";

/**
 * GET /accounts — the signed-in user. `hasPassword` is false for an account
 * made through a provider (Clerk): it signs in there, so it has no password to
 * change, and deleting it is confirmed with its email instead.
 */
export const AccountOutSchema = zod.object({
	id: zod.string(),
	username: zod.string(),
	email: zod.string(),
	hasPassword: zod.boolean(),
	/** The sign-in provider's picture of them (Google's, GitHub's…), or null. */
	avatarUrl: zod.string().nullable(),
});

/** PATCH /accounts/password — the current password, and the new one. */
export const ChangePasswordInSchema = zod.object({
	currentPassword: zod.string().min(1),
	newPassword: zod.string().min(1),
});

/** What the owner types to delete their account — the same however it signs in. */
export const DELETE_ACCOUNT_PHRASE = "sudo account delete";

/** DELETE /accounts — confirmed with DELETE_ACCOUNT_PHRASE, typed. */
export const DeleteAccountInSchema = zod.object({
	confirmation: zod.string(),
});

/** DELETE /accounts — the account is gone. */
export const DeleteAccountOutSchema = zod.object({
	status: zod.literal("deleted"),
});

/** GET /accounts — the signed-in user. */
export type AccountOut = zod.infer<typeof AccountOutSchema>;
/** PATCH /accounts/password — the current password, and the new one. */
export type ChangePasswordIn = zod.infer<typeof ChangePasswordInSchema>;
/** DELETE /accounts — the confirmation. */
export type DeleteAccountIn = zod.infer<typeof DeleteAccountInSchema>;
/** DELETE /accounts — the account is gone. */
export type DeleteAccountOut = zod.infer<typeof DeleteAccountOutSchema>;
