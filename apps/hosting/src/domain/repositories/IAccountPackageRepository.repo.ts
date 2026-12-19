import { AccountPackage } from "../entities/AccountPackage";

/** How a user's library can be narrowed down. */
export type AccountPackageFilters = {
	/** Text to search the package's npm name for. */
	q?:    string;
	type?: "board" | "component";
};

/**
 * A library entry from before libraries kept names: the version it stood for
 * (see ConvertVersionedLibrary).
 */
export type VersionedAccountPackage = { id: string; userId: string; name: string; version: string };

/** The packages users added — their libraries, by name. */
export interface IAccountPackageRepository {
	save(pkg: AccountPackage): Promise<AccountPackage>;
	/**
	 * Adds these packages to the user's library, all at once (one
	 * transaction) — each unless the user already has that name.
	 * @returns The user's entry of each — new or already there.
	 */
	addAll(userId: string, entries: AccountPackage[]): Promise<AccountPackage[]>;
	findById(id: string): Promise<AccountPackage | null>;
	/** A user's entry of a package, by its npm name. */
	findByUserName(userId: string, name: string): Promise<AccountPackage | null>;
	/** A user's library. */
	findAllByUser(userId: string, filters?: AccountPackageFilters): Promise<AccountPackage[]>;
	/** The workflows that run on it as their board. */
	findBoardWorkflowIds(id: string): Promise<string[]>;
	/** Whether a workflow uses it as one of its components. */
	isUsedAsComponent(id: string): Promise<boolean>;
	/** Removes it with its links — detach the workflows on it first. */
	delete(id: string): Promise<void>;

	/** The entries that still stand for a version (ConvertVersionedLibrary). */
	findVersioned(): Promise<VersionedAccountPackage[]>;
	/**
	 * Folds `duplicateIds` into `survivorId` — their workflow links point at it,
	 * they're removed — and marks the survivor converted (no version).
	 */
	merge(survivorId: string, duplicateIds: string[]): Promise<void>;
}
