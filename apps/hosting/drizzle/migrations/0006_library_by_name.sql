PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_account_packages` (
	`id` text(36) PRIMARY KEY NOT NULL,
	`user_id` text(36) NOT NULL,
	`name` text(214) DEFAULT '' NOT NULL,
	`registry` text(512) DEFAULT '' NOT NULL,
	`type` text DEFAULT 'component' NOT NULL,
	`token` text(512),
	`package_id` text(36),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`package_id`) REFERENCES `packages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Each library entry takes its name, registry and type from the version it stood for;
-- ConvertVersionedLibrary then merges the entries of one name and puts the versions in the workflows.
INSERT INTO `__new_account_packages`("id", "user_id", "name", "registry", "type", "token", "package_id") SELECT ap."id", ap."user_id", p."spec", p."registry", p."type", ap."token", ap."package_id" FROM `account_packages` ap JOIN `packages` p ON p."id" = ap."package_id";--> statement-breakpoint
DROP TABLE `account_packages`;--> statement-breakpoint
ALTER TABLE `__new_account_packages` RENAME TO `account_packages`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `account_packages_user_package_unique` ON `account_packages` (`user_id`,`package_id`);