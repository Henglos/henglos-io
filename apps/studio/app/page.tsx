"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getCookie } from "@shared/lib/cookies";
import { authPath } from "@/features/auth/AuthFeature";

export default function RootPage() {

	const router = useRouter();

	useEffect(() => {

		// Signed in: the hub. Otherwise /auth, on Log in — Sign up is a tab away.
		router.replace(getCookie("accessToken") ? "/hub" : authPath("login"));

	}, [router]);

	return null;

}
