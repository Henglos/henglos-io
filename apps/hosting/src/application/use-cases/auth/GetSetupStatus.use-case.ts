import { Inject, Injectable } from "@nestjs/common";
import { type IUserRepository } from "@/domain/repositories/IUserRepository.repo";
import type { SetupStatusOut } from "@henglosio/shared";

/**
 * Whether the installation has an account yet. The studio's /auth opens on
 * Sign up until it has one, on Log in after.
 */
@Injectable()
export class GetSetupStatusUseCase {

	constructor(
		@Inject("IUserRepository") private readonly userRepository: IUserRepository,
	) {}

	async execute(): Promise<SetupStatusOut> {

		const hasUser = await this.userRepository.hasUserRegistered();
		return { hasUser };

	}

}
