import { Inject, Injectable } from "@nestjs/common";
import { randomBytes } from "node:crypto";

import { User } from "@/domain/entities/User";
import { Email } from "@/domain/value-object/Email";
import { Password } from "@/domain/value-object/Password";
import { Username } from "@/domain/value-object/Username";

import { EmailAlreadyExists, UsernameAlreadyExists } from "@/application/errors/use-cases/Auth.error";

import { type IUserRepository } from "@/domain/repositories/IUserRepository.repo";
import { SyncDefaultPackagesUseCase } from "@/application/use-cases/package/SyncDefaultPackages.use-case";
import { TelemetryService } from "@/application/services/Telemetry.service";

/**
 * Creates an account — anyone may sign up (the studio's /auth), the first
 * one included. It starts with the default
 * packages (config/default-packages.json) in its library — see
 * SyncDefaultPackagesUseCase, which also adds the ones an update brings.
 */
@Injectable()
export class RegisterUserUseCase {

	constructor(
		@Inject("IUserRepository") private readonly userRepository: IUserRepository,
		private readonly syncDefaultPackages: SyncDefaultPackagesUseCase,
		private readonly telemetry: TelemetryService,
	) {}

	/**
	 * @throws the value objects' errors for an invalid email, username or password;
	 *   EmailAlreadyExists / UsernameAlreadyExists.
	 */
	async execute(email: string, username: string, password: string) {

		const _email = Email.create(email);
		const _username = Username.create(username);
		Password.validate(password);

		const hasEmail = await this.userRepository.findByEmail(_email);
		if (hasEmail) throw new EmailAlreadyExists;

		const hasUsername = await this.userRepository.findByUsername(_username);
		if (hasUsername) throw new UsernameAlreadyExists;

		return this.create({ email: _email.getValue(), username: _username.getValue(), password });

	}

	/**
	 * The account of someone an identity provider vouches for (Clerk), signing
	 * in for the first time: `email` (verified there), a username made from
	 * `name` — valid, and free (" 2", " 3"… after it when taken) — and a random
	 * password nobody knows: they sign in through the provider. `avatarUrl`,
	 * the provider's picture of them.
	 *
	 * @throws EmailAlreadyExists when an account has that email.
	 */
	async forIdentity(email: string, name: string, avatarUrl: string | null = null): Promise<User> {

		const _email = Email.create(email);
		if (await this.userRepository.findByEmail(_email)) throw new EmailAlreadyExists;

		const base = usernameFrom(name, email);
		let username = base;
		for (let n = 2; await this.userRepository.findByUsername(Username.create(username)); n++) {
			const suffix = ` ${n}`;
			username = base.slice(0, USERNAME_MAX - suffix.length).trimEnd() + suffix;
		}

		return this.create({ email: _email.getValue(), username, password: randomPassword(), hasPassword: false, avatarUrl });

	}

	private async create(input: Parameters<typeof User.create>[0]): Promise<User> {

		let user = await User.create(input);
		user = await this.userRepository.save(user);

		// One that can't be installed (its registry is down…) is skipped: the account
		// is made anyway, and the next start tries it again.
		await this.syncDefaultPackages.execute(user.id!);
		this.telemetry.capture("user_registered");

		return user;

	}

}

// Username's rules: 3 to 30 of letters, digits and spaces.
const USERNAME_MAX = 30;

/** A valid username from a provider's name for someone — their email's local part when it has none usable. */
export function usernameFrom(name: string, email: string): string {
	const clean = (text: string) => text
		.normalize("NFD").replace(/[̀-ͯ]/g, "")    // "João" → "Joao"
		.replace(/[^A-Za-z0-9 ]+/g, " ").trim().replace(/\s+/g, " ")
		.slice(0, USERNAME_MAX).trimEnd();
	const fromName = clean(name);
	if (fromName.length >= 3) return fromName;
	const fromEmail = clean(email.split("@")[0] ?? "");
	return fromEmail.length >= 3 ? fromEmail : `user ${fromEmail}`.trimEnd().padEnd(3, "0");
}

/** A password that meets the rules (a capital, a digit, 8–35) and no one knows. */
function randomPassword(): string {
	return `${randomBytes(18).toString("base64url")}A1`;
}
