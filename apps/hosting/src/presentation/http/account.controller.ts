import { Body, Controller, Delete, Get, HttpCode, Patch, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { GetMeAccountUseCase } from "@/application/use-cases/account/GetMeAccount.use-case";
import { DeleteAccountUseCase } from "@/application/use-cases/account/DeleteAccount.use-case";
import { ChangePasswordUseCase } from "@/application/use-cases/account/ChangePassword.use-case";
import { MinimalUser } from "@/domain/entities/AuthUser";
import { AuthUser } from "@/infrastructure/http/decorators/AuthUser.decorator";
import { AuthGuard } from "@/infrastructure/http/guards/Auth.guard";
import { AUTH_RATE_LIMIT } from "@/infrastructure/http/guards/RateLimit.guard";
import { ZodValidationPipe } from "@/infrastructure/http/pipes/ZodValidation.pipe";
import {
	type AccountOut,
	ChangePasswordInSchema,
	type ChangePasswordIn,
	DeleteAccountInSchema,
	type DeleteAccountIn,
	type DeleteAccountOut,
} from "@henglosio/shared";

/** /io/api/v1/accounts — the signed-in user's own account. */
@Controller("accounts")
@UseGuards(AuthGuard)
export class AccountController {

	constructor(
		private readonly getMeAccountUseCase: GetMeAccountUseCase,
		private readonly deleteAccountUseCase: DeleteAccountUseCase,
		private readonly changePasswordUseCase: ChangePasswordUseCase,
	) {}

	/** GET /accounts — who's signed in: id, email, username, picture, and whether they have a password. */
	@Get()
	async getMeAccount(
		@AuthUser() minimalUser: MinimalUser
	): Promise<AccountOut> {

		const user = await this.getMeAccountUseCase.execute(minimalUser.userId);

		return {
			id: user.id!,
			email: user.email.getValue(),
			username: user.username.getValue(),
			hasPassword: user.hasPassword,
			avatarUrl: user.avatarUrl,
		};

	}

	/** PATCH /accounts/password — a new password, given the current one (accounts with a password only). */
	@Patch("password")
	@HttpCode(204)
	@Throttle({ default: AUTH_RATE_LIMIT })
	async changePassword(
		@AuthUser() minimalUser: MinimalUser,
		@Body(new ZodValidationPipe(ChangePasswordInSchema)) body: ChangePasswordIn,
	): Promise<void> {
		await this.changePasswordUseCase.execute(minimalUser.userId, body.currentPassword, body.newPassword);
	}

	/** DELETE /accounts — deletes the account and everything of theirs, confirmed with the password (or the email, without one). */
	@Delete()
	@Throttle({ default: AUTH_RATE_LIMIT })
	async deleteAccount(
		@AuthUser() minimalUser: MinimalUser,
		@Body(new ZodValidationPipe(DeleteAccountInSchema)) body: DeleteAccountIn,
	): Promise<DeleteAccountOut> {

		await this.deleteAccountUseCase.execute(minimalUser.userId, body.confirmation);

		return { status: "deleted" };

	}

}
