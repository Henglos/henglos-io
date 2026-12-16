"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getCookie } from "@shared/lib/cookies";
import { getSetupStatus } from "@shared/api";
import { authPath } from "@/features/auth/AuthFeature";

export default function RootPage() {

	const router = useRouter();

	useEffect(() => {

		const check = async () => {

			const token = getCookie("accessToken");
			if (token) {
				router.replace("/hub");
				return;
			}

			try {
				const { hasUser } = await getSetupStatus();
				// No account yet: the first one is made — /auth opens on Sign up.
				router.replace(authPath(hasUser ? "login" : "signup"));
			} catch {
				router.replace(authPath("login"));
			}

		};

		check();

	}, [router]);

	return null;

}
