"use client";

import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@henglosio/ui";
import { startClarity } from "@shared/lib/clarity";

const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			staleTime: 1000 * 30,
			retry: 1,
		},
	},
});

export const Providers = ({ children }: { children: React.ReactNode }) => {
	// Production only (see startClarity).
	useEffect(startClarity, []);

	return (
		<QueryClientProvider client={queryClient}>
			{children}
			<ToastProvider />
		</QueryClientProvider>
	);
};
