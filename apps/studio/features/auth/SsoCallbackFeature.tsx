"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { AuthenticateWithRedirectCallback } from "@clerk/react";
import { Text } from "@henglosio/ui";
import { getAuthProviders } from "@shared/api";
import { ClerkRoot } from "./components/ClerkSignIn.component";

/**
 * Where Google, GitHub… send the browser back: Clerk finishes its sign-in (or
 * makes the account) and goes on to /auth, which trades the Clerk session for
 * the hosting's. Anything Clerk still needs (a sign-up field the dashboard
 * requires, say) also lands on /auth — keep those off in the dashboard.
 */
export const SsoCallbackFeature = () => {

	const router = useRouter();
	const { data: providers } = useQuery({ queryKey: ["auth-providers"], queryFn: getAuthProviders, staleTime: Infinity });
	const clerk = providers?.clerk;

	useEffect(() => {
		if (providers && !clerk) router.replace("/auth");
	}, [providers, clerk, router]);

	return (
		<main className="w-full h-full flex items-center justify-center bg-canvas">
			<Text variant="low" size="sm">Signing in…</Text>
			{clerk && (
				<ClerkRoot publishableKey={clerk.publishableKey}>
					<AuthenticateWithRedirectCallback
						signInForceRedirectUrl="/auth"
						signUpForceRedirectUrl="/auth"
						continueSignUpUrl="/auth"
						signInUrl="/auth"
						signUpUrl="/auth"
					/>
				</ClerkRoot>
			)}
		</main>
	);

};
