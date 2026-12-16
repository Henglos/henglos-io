"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Input, Text } from "@henglosio/ui";
import { useQuery } from "@tanstack/react-query";
import { getAuthProviders, loginUser, registerUser } from "@shared/api";
import PixelBlast from "@/shared/components/PixelBlastBackground/PixelBlast";
import Image from "next/image";
import clsx from "clsx";
import { Eye, EyeOff } from "lucide-react";
import { isPasswordValid, PasswordRules } from "./components/PasswordRules.component";
import { ClerkRoot, SocialButtons } from "./components/ClerkSignIn.component";

export type AuthMode = "login" | "signup";

/** Where /auth opens on `mode` — Log in, or Sign up. */
export const authPath = (mode: AuthMode) => mode === "signup" ? "/auth?mode=signup" : "/auth";

/**
 * Log in and sign up, one page: /auth logs in, /auth?mode=signup makes an
 * account (anyone may) and logs into it. The tab is the URL's, so a link or
 * a redirect opens the right one.
 *
 * When the hosting has Clerk set up, "Continue with Google…" buttons
 * (HIO_CLERK_PROVIDERS) sit above the form — Clerk runs headless, no widget.
 */
export const AuthFeature = () => {

	const router = useRouter();
	const mode: AuthMode = useSearchParams().get("mode") === "signup" ? "signup" : "login";
	const signup = mode === "signup";

	const [username, setUsername] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [loading, setLoading] = useState(false);

	const { data: providers, isPending } = useQuery({ queryKey: ["auth-providers"], queryFn: getAuthProviders, staleTime: Infinity });
	const clerk = providers?.clerk ?? null;

	const switchTo = (next: AuthMode) => {
		if (next !== mode) router.replace(authPath(next));
	};

	const handleSubmit = async (e: React.FormEvent) => {

		e.preventDefault();
		setLoading(true);

		try {
			// A new account is logged into right away.
			if (signup) await registerUser({ username, email, password });
			await loginUser(email, password);
			router.push("/hub");
		} catch {
			// The error is a toast (shared/lib/http).
		} finally {
			setLoading(false);
		}

	};

	return (

		<main className="grid grid-cols-2 w-full h-full bg-canvas">

			<div className="flex justify-center items-center w-full h-full relative">

				<PixelBlast
					className="absolute! top-0 left-0 w-full h-full"
					style={{}}
					variant="circle"
					pixelSize={4}
					color="#35d363"
					patternScale={3}
					patternDensity={1}
					pixelSizeJitter={1}
					enableRipples
					rippleSpeed={0.4}
					rippleThickness={0.12}
					rippleIntensityScale={1.5}
					liquid={false}
					liquidStrength={0.12}
					liquidRadius={1.2}
					liquidWobbleSpeed={5}
					speed={0.5}
					edgeFade={0.15}
				/>

				<Image src="/logo.svg" alt="Henglos IO" width={300} height={300} className="z-10" draggable={false} unselectable="on"/>

			</div>

			<div className="z-10 w-full h-full right-0 flex items-center justify-center bg-canvas border-l border-line">

				{!isPending && (

				<form
					onSubmit={handleSubmit}
					className="z-10 w-80 flex flex-col gap-4 items-center"
				>

					<div role="tablist" className="w-full grid grid-cols-2 p-0.5 rounded-md border border-line bg-chrome">
						{(["login", "signup"] as const).map(tab => (
							<button
								key={tab}
								type="button"
								role="tab"
								aria-selected={mode === tab}
								onClick={() => switchTo(tab)}
								className={clsx(
									"py-1.5 rounded text-sm cursor-pointer transition-colors",
									mode === tab ? "bg-active text-fg" : "text-fg-muted hover:text-fg",
								)}
							>
								{tab === "login" ? "Log in" : "Sign up"}
							</button>
						))}
					</div>

					<Text variant="high" size="xl">{signup ? "Create your account" : "Welcome back"}</Text>

					{clerk && (
						<>
							<ClerkRoot publishableKey={clerk.publishableKey}>
								<SocialButtons providers={clerk.providers} />
							</ClerkRoot>
							<div className="w-full flex items-center gap-3">
								<span className="flex-1 border-t border-line" />
								<Text variant="low" size="sm">or</Text>
								<span className="flex-1 border-t border-line" />
							</div>
						</>
					)}

					{signup && (
						<Input.Root>
							<Input.Label>Username</Input.Label>
							<Input.Field
								type="text"
								value={username}
								onChange={(e) => setUsername(e.target.value)}
								placeholder="your_username"
								autoComplete="username"
								required
							/>
						</Input.Root>
					)}

					<Input.Root>
						<Input.Label>Email</Input.Label>
						<Input.Field
							type="email"
							value={email}
							onChange={(e) => setEmail(e.target.value)}
							placeholder="you@example.com"
							autoComplete="email"
							required
						/>
					</Input.Root>

					<Input.Root>
						<Input.Label>Password</Input.Label>
						<Input.Field
							type={showPassword ? "text" : "password"}
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							placeholder="x x x x x x"
							autoComplete={signup ? "new-password" : "current-password"}
							required
						/>
						<Input.Affix
							className="cursor-pointer"
							onClick={() => setShowPassword((v) => !v)}
						>
							{showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
						</Input.Affix>
					</Input.Root>

					{signup && <PasswordRules password={password} />}

					<Button.Root
						type="submit"
						variant="primary"
						disabled={loading || (signup && !isPasswordValid(password))}
						className="w-full py-4!"
					>
						<Button.Label>
							{loading ? "Wait…" : signup ? "Sign up" : "Log in"}
						</Button.Label>
					</Button.Root>

				</form>

				)}

			</div>

		</main>

	);

};
