import { Suspense } from "react";
import { AuthFeature } from "@/features/auth/AuthFeature";

// The tab (?mode=signup) is read on the client: useSearchParams wants a Suspense boundary.
const AuthPage = () => (
	<Suspense fallback={null}>
		<AuthFeature />
	</Suspense>
);

export default AuthPage;
