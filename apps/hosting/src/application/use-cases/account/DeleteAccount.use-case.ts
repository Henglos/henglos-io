import { Inject, Injectable } from "@nestjs/common";
import { type IUserRepository } from "@/domain/repositories/IUserRepository.repo";
import { Password } from "@/domain/value-object/Password";
import { UserNotFound } from "@/application/errors/User.error";
import { AccountDeleteNotConfirmed } from "@/application/errors/use-cases/Auth.error";

/** How the owner confirms: their password — or, for an account made through a provider (no password they know), its email typed again. */
export type DeleteAccountConfirmation = { password?: string; email?: string };

/**
 * Deletes the user's account and everything of theirs — workflows, library,
 * drivers, credentials (IUserRepository.delete). Confirmed the way the account
 * signs in: its password, or its email for one made through a provider.
 */
@Injectable()
export class DeleteAccountUseCase {

	constructor(
		@Inject("IUserRepository") private readonly userRepository: IUserRepository,
	) {}

	/** @throws UserNotFound; AccountDeleteNotConfirmed when the confirmation doesn't match. */
	async execute(userId: string, confirmation: DeleteAccountConfirmation): Promise<void> {

		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound;

		const confirmed = user.hasPassword
			? !!confirmation.password && await Password.verify(confirmation.password, user.password)
			: confirmation.email?.trim().toLowerCase() === user.email.getValue().toLowerCase();
		if (!confirmed) throw new AccountDeleteNotConfirmed;

		await this.userRepository.delete(user.id!);

	}

}
