/**
 * Where people sign in besides the hosting itself — Clerk (ClerkAuthStrategy).
 * Deleting an account deletes them there too, so a new sign-in doesn't bring
 * the deleted account back as an empty one.
 */
export interface IIdentityProvider {

	/**
	 * Deletes whoever has `email` at the provider. Nothing to do when it isn't
	 * set up, or has no one with that email.
	 *
	 * @throws IdentityDeleteFailed when the provider couldn't be reached or refused.
	 */
	deleteByEmail(email: string): Promise<void>;

}
