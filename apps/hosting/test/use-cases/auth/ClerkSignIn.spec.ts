// @henglosio/shared's CJS build pulls uuid (ESM-only), which jest can't load — see actionResponse.spec.ts.
jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));

const verifyToken = jest.fn();
const getUser = jest.fn();
const getUserList = jest.fn();
const deleteUser = jest.fn();
jest.mock('@clerk/backend', () => ({
	verifyToken: (...args: unknown[]) => verifyToken(...args),
	createClerkClient: () => ({ users: {
		getUser: (...args: unknown[]) => getUser(...args),
		getUserList: (...args: unknown[]) => getUserList(...args),
		deleteUser: (...args: unknown[]) => deleteUser(...args),
	} }),
}));

import { ClerkAuthStrategy } from '@/infrastructure/auth/ClerkAuthStrategy.impl';
import { RegisterUserUseCase, usernameFrom } from '@/application/use-cases/auth/RegisterUser.use-case';
import { User } from '@/domain/entities/User';
import type { IUserRepository } from '@/domain/repositories/IUserRepository.repo';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '@/config/env.schema';

// BaseError resets the prototype (its subclasses aren't instanceof themselves): errors are told apart by id.

const config = (env: Partial<Env>) => ({ get: (key: keyof Env) => env[key] }) as unknown as ConfigService<Env, true>;
const CLERK = { HIO_CLERK_SECRET_KEY: 'sk_test_x', HIO_CLERK_PUBLISHABLE_KEY: 'pk_test_x', HIO_PUBLIC_URL: 'https://hio.example.com/' };

const person = (over: Record<string, unknown> = {}) => ({
	id: 'user_1',
	username: null,
	firstName: 'Ana',
	lastName: 'Lima',
	primaryEmailAddressId: 'idn_1',
	emailAddresses: [{ id: 'idn_1', emailAddress: 'ana@example.com', verification: { status: 'verified' } }],
	// Clerk's generated stand-in — not a picture of hers.
	hasImage: false,
	imageUrl: 'https://img.clerk.com/generated',
	...over,
});

describe('ClerkAuthStrategy', () => {

	const users = { findByEmail: jest.fn(), update: jest.fn() } as unknown as jest.Mocked<IUserRepository>;

	beforeEach(() => {
		jest.clearAllMocks();
		verifyToken.mockResolvedValue({ sub: 'user_1' });
		getUser.mockResolvedValue(person());
	});

	it('refuses while Clerk isn\'t set up', async () => {
		const strategy = new ClerkAuthStrategy(users, config({ HIO_PUBLIC_URL: 'https://hio.example.com' }));
		await expect(strategy.authenticate({ token: 't' })).rejects.toMatchObject({ id: 'invalid_auth_strategy' });
	});

	it('checks the token against the studio\'s origin, and finds the account by the verified email', async () => {
		const ana = { avatarUrl: null } as User;
		Object.setPrototypeOf(ana, User.prototype);
		(users.findByEmail as jest.Mock).mockResolvedValue(ana);

		const strategy = new ClerkAuthStrategy(users, config(CLERK));
		await expect(strategy.authenticate({ token: 'session' })).resolves.toBe(ana);
		expect(verifyToken).toHaveBeenCalledWith('session', { secretKey: 'sk_test_x', authorizedParties: ['https://hio.example.com'] });
		expect(getUser).toHaveBeenCalledWith('user_1');
		expect(users.update).not.toHaveBeenCalled();
	});

	it('keeps the provider\'s picture of them fresh — and only a real one', async () => {
		const ana = { avatarUrl: 'https://old.example/pic', touch() {} } as unknown as User;
		Object.setPrototypeOf(ana, User.prototype);
		(users.findByEmail as jest.Mock).mockResolvedValue(ana);
		getUser.mockResolvedValue(person({ hasImage: true, imageUrl: 'https://img.clerk.com/ana' }));

		const strategy = new ClerkAuthStrategy(users, config(CLERK));
		await strategy.authenticate({ token: 'session' });
		expect(ana.avatarUrl).toBe('https://img.clerk.com/ana');
		expect(users.update).toHaveBeenCalledWith(ana);
	});

	it('asks for an account to be made the first time, named after the person', async () => {
		(users.findByEmail as jest.Mock).mockResolvedValue(null);
		const strategy = new ClerkAuthStrategy(users, config(CLERK));
		await expect(strategy.authenticate({ token: 'session' })).resolves.toEqual({ signUp: { email: 'ana@example.com', name: 'Ana Lima', avatarUrl: null } });
	});

	it('takes the origins it\'s told', async () => {
		(users.findByEmail as jest.Mock).mockResolvedValue(null);
		const strategy = new ClerkAuthStrategy(users, config({ ...CLERK, HIO_CLERK_AUTHORIZED_PARTIES: 'https://a.example, http://localhost:3000' }));
		await strategy.authenticate({ token: 'session' });
		expect(verifyToken.mock.calls[0][1].authorizedParties).toEqual(['https://a.example', 'http://localhost:3000']);
	});

	it('refuses a token that doesn\'t check out, or none', async () => {
		verifyToken.mockRejectedValue(new Error('token-expired'));
		const strategy = new ClerkAuthStrategy(users, config(CLERK));
		await expect(strategy.authenticate({ token: 'old' })).rejects.toMatchObject({ id: 'invalid_provider_token' });
		await expect(strategy.authenticate({})).rejects.toMatchObject({ id: 'invalid_provider_token' });
	});

	it('refuses an unverified email — an account here is keyed by it', async () => {
		getUser.mockResolvedValue(person({ emailAddresses: [{ id: 'idn_1', emailAddress: 'ana@example.com', verification: { status: 'unverified' } }] }));
		const strategy = new ClerkAuthStrategy(users, config(CLERK));
		await expect(strategy.authenticate({ token: 'session' })).rejects.toMatchObject({ id: 'provider_email_not_verified' });
		expect(users.findByEmail).not.toHaveBeenCalled();
	});

});

describe('ClerkAuthStrategy.deleteByEmail', () => {

	const users = {} as IUserRepository;
	beforeEach(() => jest.clearAllMocks());

	it("deletes the Clerk user with exactly that email — not one whose email only contains it", async () => {
		getUserList.mockResolvedValue({ data: [
			person({ id: 'user_1' }),
			person({ id: 'user_2', emailAddresses: [{ id: 'idn_2', emailAddress: 'xana@example.com' }] }),
		] });
		await new ClerkAuthStrategy(users, config(CLERK)).deleteByEmail(' Ana@Example.com ');

		expect(getUserList).toHaveBeenCalledWith(expect.objectContaining({ emailAddress: ['ana@example.com'] }));
		expect(deleteUser.mock.calls).toEqual([['user_1']]);
	});

	it('does nothing while Clerk isn\'t set up', async () => {
		await new ClerkAuthStrategy(users, config({ HIO_PUBLIC_URL: 'https://hio.example.com' })).deleteByEmail('ana@example.com');
		expect(getUserList).not.toHaveBeenCalled();
	});

	it('a Clerk that fails is IdentityDeleteFailed', async () => {
		getUserList.mockRejectedValue(new Error('503'));
		await expect(new ClerkAuthStrategy(users, config(CLERK)).deleteByEmail('ana@example.com'))
			.rejects.toMatchObject({ id: 'identity_delete_failed' });
	});

});

describe('RegisterUserUseCase.forIdentity', () => {

	it('makes a valid username from a name, or the email', () => {
		expect(usernameFrom('João da Silva', 'j@x.io')).toBe('Joao da Silva');
		expect(usernameFrom('', 'maria.souza+hio@x.io')).toBe('maria souza hio');
		expect(usernameFrom('李', 'li@x.io')).toBe('user li');
		expect(usernameFrom('a'.repeat(40), 'a@x.io')).toHaveLength(30);
	});

	it('makes the account with a free username and a password nobody knows', async () => {
		const taken = new Set(['Ana Lima', 'Ana Lima 2']);
		const saved: User[] = [];
		const users = {
			findByEmail: jest.fn().mockResolvedValue(null),
			findByUsername: jest.fn(async (name: { getValue(): string }) => taken.has(name.getValue()) ? ({} as User) : null),
			save: jest.fn(async (user: User) => { saved.push(user); return Object.assign(user, { id: 'u1' }); }),
		} as unknown as IUserRepository;
		const sync = { execute: jest.fn() };
		const telemetry = { capture: jest.fn() };

		const register = new RegisterUserUseCase(users, sync as never, telemetry as never);
		const user = await register.forIdentity('ana@example.com', 'Ana Lima');

		expect(user.username.getValue()).toBe('Ana Lima 3');
		expect(user.email.getValue()).toBe('ana@example.com');
		expect(sync.execute).toHaveBeenCalledWith('u1');
		expect(saved).toHaveLength(1);
	});

	it('refuses an email that has an account', async () => {
		const users = { findByEmail: jest.fn().mockResolvedValue({}) } as unknown as IUserRepository;
		const register = new RegisterUserUseCase(users, { execute: jest.fn() } as never, { capture: jest.fn() } as never);
		await expect(register.forIdentity('ana@example.com', 'Ana')).rejects.toMatchObject({ id: 'email_already_exists' });
	});

});
