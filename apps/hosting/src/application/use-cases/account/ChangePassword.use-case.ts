import { Inject, Injectable } from "@nestjs/common";
import { type IUserRepository } from "@/domain/repositories/IUserRepository.repo";
import { Password } from "@/domain/value-object/Password";
import { UserNotFound } from "@/application/errors/User.error";
import { PasswordNotSet, WrongCurrentPassword } from "@/application/errors/use-cases/Auth.error";

/**
 * Changes the signed-in user's password, given the current one. Only for an
 * account with a password its owner knows: one made through a provider
 * (Clerk) signs in there, and changes it there.
 */
@Injectable()
export class ChangePasswordUseCase {

	constructor(
		@Inject("IUserRepository") private readonly userRepository: IUserRepository,
	) {}

	/**
	 * @throws UserNotFound; PasswordNotSet for an account made through a
	 *   provider; WrongCurrentPassword; the Password rules' errors for `next`.
	 */
	async execute(userId: string, current: string, next: string): Promise<void> {

		const user = await this.userRepository.findById(userId);
		if (!user) throw new UserNotFound;
		if (!user.hasPassword) throw new PasswordNotSet;

		if (!(await Password.verify(current, user.password))) throw new WrongCurrentPassword;

		await user.changePassword(next);
		await this.userRepository.update(user);

	}

}
