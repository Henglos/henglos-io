import { BaseError } from "../BaseError";

/** Another account uses that email. */
export class EmailAlreadyExists extends BaseError {

	constructor() {
		super(400, "email_already_exists");
	}

}

/** Another account uses that username. */
export class UsernameAlreadyExists extends BaseError {

	constructor() {
		super(400, "username_already_exists");
	}

}

/** The email and password don't match an account. */
export class WrongAuthCredentials extends BaseError {

	constructor() {
		super(400, "wrong_auth_credentials");
	}

}

/** A token that isn't valid — malformed, badly signed, or revoked. */
export class InvalidToken extends BaseError {

	constructor() {
		super(400, "invalid_token");
	}

}

/** A token that was valid, but has expired — refresh it. */
export class ExpiredToken extends BaseError {

	constructor() {
		super(401, "expired_token");
	}

}

/** No sign-in strategy by that name. */
export class InvalidAuthStrategy extends BaseError {

	constructor() {
		super(400, "invalid_auth_strategy");
	}

}

/** The identity provider's session (Clerk's token) isn't valid — expired, forged, or from another origin. */
export class InvalidProviderToken extends BaseError {

	constructor() {
		super(401, "invalid_provider_token");
	}

}

/** The provider's account has no verified email — an account here is keyed by one. */
export class ProviderEmailNotVerified extends BaseError {

	constructor() {
		super(400, "provider_email_not_verified");
	}

}

/** Changing the password: the current one given isn't it. */
export class WrongCurrentPassword extends BaseError {

	constructor() {
		super(400, "wrong_current_password");
	}

}

/** The account has no password its owner knows — it signs in through a provider (Clerk). */
export class PasswordNotSet extends BaseError {

	constructor() {
		super(400, "password_not_set");
	}

}

/** Deleting the account: the phrase typed isn't DELETE_ACCOUNT_PHRASE. */
export class AccountDeleteNotConfirmed extends BaseError {

	constructor() {
		super(400, "account_delete_not_confirmed");
	}

}

/** Deleting the account: the sign-in provider (Clerk) couldn't delete them — nothing was deleted. */
export class IdentityDeleteFailed extends BaseError {

	constructor() {
		super(502, "identity_delete_failed");
	}

}
