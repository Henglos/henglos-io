import { Inject, Injectable } from "@nestjs/common";
import { DELETE_ACCOUNT_PHRASE } from "@henglosio/shared";
import { type IUserRepository } from "@/domain/repositories/IUserRepository.repo";
import { UserNotFound } from "@/application/errors/User.error";
import { AccountDeleteNotConfirmed } from "@/application/errors/use-cases/Auth.error";

/**
 * Deletes the user's account and everything of theirs — workflows, library,
 * drivers, credentials (IUserRepository.delete). Confirmed with a phrase typed
 * (DELETE_ACCOUNT_PHRASE), the same however the account signs in: a password
 * it may not have, or have forgotten, isn't asked.
 */
@Injectable()
export class DeleteAccountUseCase {

	constructor(
		@Inject("IUserRepository") private readonly userRepository: IUserRepository,
	) {}

	/** @throws UserNotFound; AccountDeleteNotConfirmed when `confirmation` isn't the phrase. */
	async execute(userId: string, confirmation: string): Promise<void> {

		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound;

		if (confirmation.trim() !== DELETE_ACCOUNT_PHRASE) throw new AccountDeleteNotConfirmed;

		await this.userRepository.delete(user.id!);

	}

}
