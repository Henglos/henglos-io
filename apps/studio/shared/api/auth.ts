import type { RegisterUserIn, LoginUserOut, SetupStatusOut, AuthProvidersOut } from "@henglosio/shared";
import { setCookie, removeCookie } from "@shared/lib/cookies";
import { http } from "@shared/lib/http";

export type RegisterPayload = RegisterUserIn;

const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

const keepSession = ({ accessToken, refreshToken }: LoginUserOut): void => {
	setCookie("accessToken", accessToken);
	setCookie("refreshToken", refreshToken, REFRESH_MAX_AGE);
};

export const loginUser = async (email: string, password: string): Promise<void> => {
	const { data } = await http.post<LoginUserOut>("/auth/login/local", { email, password });
	keepSession(data);
};

/** Trades a Clerk session token for this hosting's session (the account is made on first use). */
export const loginWithClerk = async (token: string): Promise<void> => {
	const { data } = await http.post<LoginUserOut>("/auth/login/clerk", { token });
	keepSession(data);
};

/** The sign-in providers this hosting has set up, besides email and password. */
export const getAuthProviders = async (): Promise<AuthProvidersOut> => {
	const { data } = await http.get<AuthProvidersOut>("/auth/providers");
	return data;
};

export const registerUser = async (payload: RegisterPayload): Promise<void> => {
	await http.post("/auth/register", payload);
};

export const logoutUser = (): void => {
	removeCookie("accessToken");
	removeCookie("refreshToken");
};

export const getSetupStatus = async (): Promise<SetupStatusOut> => {
	const { data } = await http.get<SetupStatusOut>("/auth/setup-status");
	return data;
};
