import { Module } from "@nestjs/common";
import { LocalAuthStrategy } from "./LocalAuthStrategy.impl";
import { ClerkAuthStrategy } from "./ClerkAuthStrategy.impl";
import { DatabaseModule } from "../database/Database.module";

/**
 * The sign-in strategies, provided together as "AUTH_STRATEGIES" — what
 * AuthStrategyRegistry is built from. A new way to sign in is added here.
 * Clerk's is always there, and refuses while HIO_CLERK_SECRET_KEY is unset.
 * Clerk is also "IIdentityProvider": where a deleted account's person goes too.
 */
@Module({
	imports: [DatabaseModule],
	providers: [
		LocalAuthStrategy,
		ClerkAuthStrategy,
		{
			provide: "AUTH_STRATEGIES",
			useFactory: (local: LocalAuthStrategy, clerk: ClerkAuthStrategy) => [local, clerk],
			inject: [LocalAuthStrategy, ClerkAuthStrategy]
		},
		{ provide: "IIdentityProvider", useExisting: ClerkAuthStrategy },
	],
	exports: [
		"AUTH_STRATEGIES",
		"IIdentityProvider",
	]
})
export class AuthModule {}
