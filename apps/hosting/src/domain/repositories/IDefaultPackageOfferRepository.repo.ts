/**
 * Which default packages (config/default-packages.json) each user was already
 * offered, by package name — so one added to the list later gets installed,
 * and one the user removed isn't installed again.
 */
export interface IDefaultPackageOfferRepository {
	/** The names of the default packages the user was offered. */
	findNamesByUser(userId: string): Promise<string[]>;
	/** Records that the user was offered these, in one insert — one already recorded is skipped. */
	saveAll(userId: string, names: string[]): Promise<void>;
}
