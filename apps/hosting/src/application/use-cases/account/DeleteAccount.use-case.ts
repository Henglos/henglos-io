import { Inject, Injectable } from "@nestjs/common";
import { DELETE_ACCOUNT_PHRASE } from "@henglosio/shared";
import { type IUserRepository } from "@/domain/repositories/IUserRepository.repo";
import type { IIdentityProvider } from "@/domain/interfaces/IIdentityProvider.interface";
import { UserNotFound } from "@/application/errors/User.error";
import { AccountDeleteNotConfirmed } from "@/application/errors/use-cases/Auth.error";

/**
 * Deletes the user's account and everything of theirs — workflows, library,
 * drivers, credentials (IUserRepository.delete) — and the person at the sign-in
 * provider (Clerk), so signing in again doesn't make a new, empty account. Confirmed with a phrase typed
 * (DELETE_ACCOUNT_PHRASE), the same however the account signs in: a password
 * it may not have, or have forgotten, isn't asked.
 */
@Injectable()
export class DeleteAccountUseCase {

	constructor(
		@Inject("IUserRepository") private readonly userRepository: IUserRepository,
		@Inject("IIdentityProvider") private readonly identities: IIdentityProvider,
	) {}

	/**
	 * @throws UserNotFound; AccountDeleteNotConfirmed when `confirmation` isn't
	 *   the phrase; IdentityDeleteFailed when the provider couldn't delete them
	 *   — the account is kept then, to try again.
	 */
	async execute(userId: string, confirmation: string): Promise<void> {

		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound;

		if (confirmation.trim() !== DELETE_ACCOUNT_PHRASE) throw new AccountDeleteNotConfirmed;

		// The provider first: when it fails, nothing is gone — a retry deletes both.
		await this.identities.deleteByEmail(user.email.getValue());
		await this.userRepository.delete(user.id!);

	}

}
