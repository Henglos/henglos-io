type AccountPackageCreateInput = {
	userId: string;
	name: string;
	registry: string;
	type: "board" | "component";
	token?: string | null;
};

/**
 * A package in a user's library — by npm name, no version: each workflow picks
 * the version of its board and of each component package (their `version`),
 * and PackageVersionsService reads that version from `registry`.
 */
export class AccountPackage {
	constructor(
		public readonly id: string | null,
		public readonly userId: string,
		/** Its npm name, e.g. `@henglosio/component-gpio`. */
		public readonly name: string,
		/** The registry it's read from. */
		public readonly registry: string,
		public readonly type: "board" | "component",
		/** The token to read it from its registry, for a private package; null otherwise. */
		public readonly token: string | null,
	) {}

	/** A new library entry, not saved yet (no id). */
	public static create(input: AccountPackageCreateInput) {
		return new AccountPackage(null, input.userId, input.name, input.registry, input.type, input.token ?? null);
	}
}
