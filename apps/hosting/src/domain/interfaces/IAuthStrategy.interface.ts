import { User } from "../entities/User";

/**
 * Someone a strategy vouches for who has no account yet — an identity
 * provider's user signing in for the first time. LoginUserUseCase makes the
 * account (RegisterUserUseCase.forIdentity) and signs it in.
 */
export type NewAccount = {
	signUp: {
		/** Verified by the provider. */
		email: string;
		/** What to name the account after — made a valid, free username. */
		name: string;
		/** The provider's picture of them, or null. */
		avatarUrl: string | null;
	};
};

/**
 * A way to sign in — email and password (LocalAuthStrategy), Clerk's
 * providers (ClerkAuthStrategy). Each one registers under its `type`, and
 * AuthService picks it by that name.
 */
export interface IAuthStrategy {

	/** Its name, e.g. "local". */
	type: string;

	/**
	 * Checks what was sent to sign in.
	 *
	 * @param input What the strategy expects (for "local", an email and a password).
	 * @returns The user it belongs to — or, for a provider's user with no account yet, the one to make.
	 * @throws When it doesn't belong to anyone.
	 */
	authenticate(input: unknown): Promise<User | NewAccount>;

}
