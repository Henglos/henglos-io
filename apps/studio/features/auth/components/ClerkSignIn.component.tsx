"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { ClerkProvider, useAuth, useClerk } from "@clerk/react";
import { Button } from "@henglosio/ui";
import { loginWithClerk } from "@shared/api";

/** Where the OAuth provider sends the browser back (app/auth/sso-callback). */
export const SSO_CALLBACK_PATH = "/auth/sso-callback";

/**
 * Set when a "Continue with …" button is clicked, for the trip to the provider
 * and back: a Clerk session found on /auth without it is a leftover — after a
 * log out, or an expired session — and is dropped instead of signing back in.
 */
const SIGNING_IN = "hio.clerk.signing-in";

const NAMES: Record<string, string> = {
	google: "Google", github: "GitHub", gitlab: "GitLab", microsoft: "Microsoft",
	apple: "Apple", discord: "Discord", linkedin_oidc: "LinkedIn", x: "X",
	facebook: "Facebook", bitbucket: "Bitbucket", slack: "Slack",
};
const nameOf = (provider: string) => NAMES[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1);

/**
 * Clerk, headless — no widget: the buttons and the page are the studio's, Clerk
 * only runs the OAuth flow. The key comes from the hosting at runtime, so one
 * studio build serves hostings with Clerk and without.
 */
export const ClerkRoot = ({ publishableKey, children }: { publishableKey: string; children: ReactNode }) => {

	const router = useRouter();

	return (
		<ClerkProvider
			publishableKey={publishableKey}
			routerPush={(to) => router.push(to)}
			routerReplace={(to) => router.replace(to)}
		>
			{children}
		</ClerkProvider>
	);

};

/**
 * Once Clerk has a session the user just asked for, trades its token for this
 * hosting's own session and opens the hub. If the hosting refuses it (an
 * unverified email, say) — or nobody asked (see SIGNING_IN) — the Clerk
 * session is dropped. True while it trades.
 */
const useClerkExchange = (): boolean => {

	const router = useRouter();
	const { isLoaded, isSignedIn, getToken, signOut } = useAuth();
	const started = useRef(false);

	useEffect(() => {

		if (!isLoaded || !isSignedIn || started.current) return;
		started.current = true;

		const asked = sessionStorage.getItem(SIGNING_IN) !== null;
		sessionStorage.removeItem(SIGNING_IN);

		(async () => {
			if (!asked) {
				await signOut();
				started.current = false;
				return;
			}
			try {
				const token = await getToken();
				if (!token) throw new Error("Clerk gave no session token");
				await loginWithClerk(token);
				router.push("/hub");
			} catch {
				// The hosting's error is a toast (shared/lib/http).
				started.current = false;
				await signOut({ redirectUrl: "/auth" });
			}
		})();

	}, [isLoaded, isSignedIn, getToken, signOut, router]);

	return !!isSignedIn;

};

/**
 * A "Continue with …" button per provider. Signing in and signing up are the
 * same click: an account Clerk doesn't know yet is made on the way back.
 */
export const SocialButtons = ({ providers }: { providers: string[] }) => {

	const clerk = useClerk();
	const exchanging = useClerkExchange();
	const [going, setGoing] = useState<string | null>(null);

	const continueWith = async (provider: string) => {
		const signIn = clerk.client?.signIn;
		if (!signIn) return;
		setGoing(provider);
		sessionStorage.setItem(SIGNING_IN, provider);
		try {
			const origin = window.location.origin;
			await signIn.authenticateWithRedirect({
				strategy: `oauth_${provider}` as Parameters<typeof signIn.authenticateWithRedirect>[0]["strategy"],
				redirectUrl: origin + SSO_CALLBACK_PATH,
				redirectUrlComplete: origin + "/auth",
			});
		} catch {
			sessionStorage.removeItem(SIGNING_IN);
			setGoing(null);
		}
	};

	return (
		<div className="w-full flex flex-col gap-2">
			{providers.map(provider => (
				<Button.Root
					key={provider}
					type="button"
					variant="surface"
					className="w-full py-4!"
					disabled={!clerk.loaded || exchanging || going !== null}
					onClick={() => continueWith(provider)}
				>
					<Button.Icon>
						<Image src={`https://img.clerk.com/static/${provider}.svg`} alt="" width={16} height={16} unoptimized />
					</Button.Icon>
					<Button.Label>
						{exchanging ? "Signing in…" : going === provider ? "Wait…" : `Continue with ${nameOf(provider)}`}
					</Button.Label>
				</Button.Root>
			))}
		</div>
	);

};
