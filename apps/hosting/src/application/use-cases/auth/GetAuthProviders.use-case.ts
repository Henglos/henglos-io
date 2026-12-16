import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AuthProvidersOut } from "@henglosio/shared";
import type { Env } from "@/config/env.schema";

/**
 * The ways to sign in besides email and password, as the studio's /auth needs
 * them: Clerk's publishable key (public by design) and the providers to show
 * a button for (HIO_CLERK_PROVIDERS), when HIO_CLERK_* is set.
 * The studio gets it at runtime, so one image serves with Clerk or without.
 */
@Injectable()
export class GetAuthProvidersUseCase {

	constructor(private readonly config: ConfigService<Env, true>) {}

	execute(): AuthProvidersOut {
		const publishableKey = this.config.get("HIO_CLERK_PUBLISHABLE_KEY", { infer: true });
		if (!publishableKey) return { clerk: null };
		const providers = this.config.get("HIO_CLERK_PROVIDERS", { infer: true }).split(",");
		return { clerk: { publishableKey, providers } };
	}

}
