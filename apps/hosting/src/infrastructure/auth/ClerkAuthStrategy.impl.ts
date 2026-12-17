import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClerkClient, verifyToken, type ClerkClient } from '@clerk/backend';
import { IdentityDeleteFailed, InvalidAuthStrategy, InvalidProviderToken, ProviderEmailNotVerified } from '@/application/errors/use-cases/Auth.error';
import type { IIdentityProvider } from '@/domain/interfaces/IIdentityProvider.interface';
import { User } from '@/domain/entities/User';
import type { IAuthStrategy, NewAccount } from '@/domain/interfaces/IAuthStrategy.interface';
import { type IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import { Email } from '@/domain/value-object/Email';
import { corsOrigins, type Env } from '@/config/env.schema';

/** What signing in with "clerk" takes: the studio's Clerk session token. */
type ClerkAuthInput = { token?: unknown };

/**
 * Signing in through Clerk — any provider turned on in its dashboard (Google,
 * GitHub, email codes…): the studio signs in there and sends its session
 * token; this checks it and finds the account by the person's verified email
 * (a new one is made the first time — see NewAccount). On only with
 * HIO_CLERK_SECRET_KEY set.
 */
@Injectable()
export class ClerkAuthStrategy implements IAuthStrategy, IIdentityProvider {
	type: string = 'clerk';

	private readonly logger = new Logger(ClerkAuthStrategy.name);

	private readonly secretKey: string | undefined;
	private readonly authorizedParties: string[];
	private readonly clerk: ClerkClient | null;

	constructor(
		@Inject('IUserRepository')
		private readonly userRepository: IUserRepository,
		config: ConfigService<Env, true>,
	) {
		this.secretKey = config.get('HIO_CLERK_SECRET_KEY', { infer: true });
		const parties = config.get('HIO_CLERK_AUTHORIZED_PARTIES', { infer: true });
		this.authorizedParties = parties
			? corsOrigins(parties).filter((origin): origin is string => origin !== null)
			: [new URL(config.get('HIO_PUBLIC_URL', { infer: true })).origin];
		this.clerk = this.secretKey ? createClerkClient({ secretKey: this.secretKey }) : null;
	}

	/**
	 * @returns The account with the person's verified email — or the one to make.
	 * @throws InvalidAuthStrategy when Clerk isn't set up; InvalidProviderToken for
	 *   a token that doesn't check out; ProviderEmailNotVerified when their
	 *   primary email isn't verified.
	 */
	async authenticate(input: ClerkAuthInput): Promise<User | NewAccount> {

		if (!this.clerk || !this.secretKey) throw new InvalidAuthStrategy();
		if (typeof input?.token !== 'string' || !input.token) throw new InvalidProviderToken();

		let userId: string;
		try {
			const payload = await verifyToken(input.token, { secretKey: this.secretKey, authorizedParties: this.authorizedParties });
			userId = payload.sub;
		} catch (error) {
			// Why, for whoever runs the hosting — most often the studio's origin
			// (the token's azp) missing from HIO_CLERK_AUTHORIZED_PARTIES.
			this.logger.warn(`Clerk token refused: ${error instanceof Error ? error.message : String(error)}`);
			throw new InvalidProviderToken();
		}

		const person = await this.clerk.users.getUser(userId);
		const primary = person.emailAddresses.find(address => address.id === person.primaryEmailAddressId);
		if (!primary || primary.verification?.status !== 'verified') throw new ProviderEmailNotVerified();

		// Their picture at the provider (Google's, GitHub's…) — not Clerk's
		// generated stand-in, which hasImage false means.
		const avatarUrl = person.hasImage ? person.imageUrl : null;

		const email = Email.create(primary.emailAddress);
		const user = await this.userRepository.findByEmail(email);
		if (user) {
			// Kept fresh: a new picture there shows here at the next sign-in.
			if (user.setAvatarUrl(avatarUrl)) await this.userRepository.update(user);
			return user;
		}

		const name = person.username ?? ([person.firstName, person.lastName].filter(Boolean).join(' ') || '');
		return { signUp: { email: email.getValue(), name, avatarUrl } };

	}

	/**
	 * Deletes the Clerk users whose email is `email` — a deleted account's
	 * person. Nothing while Clerk isn't set up.
	 *
	 * @throws IdentityDeleteFailed when Clerk can't be reached or refuses.
	 */
	async deleteByEmail(email: string): Promise<void> {

		if (!this.clerk) return;
		const wanted = email.trim().toLowerCase();

		try {
			const { data } = await this.clerk.users.getUserList({ emailAddress: [wanted], limit: 10 });
			// Only an exact match — never someone else's account.
			const people = data.filter(person => person.emailAddresses.some(address => address.emailAddress.toLowerCase() === wanted));
			for (const person of people) await this.clerk.users.deleteUser(person.id);
		} catch (error) {
			this.logger.error(`Couldn't delete ${wanted} at Clerk: ${error instanceof Error ? error.message : String(error)}`);
			throw new IdentityDeleteFailed();
		}

	}
}
