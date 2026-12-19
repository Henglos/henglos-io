ALTER TABLE "account_packages" ALTER COLUMN "package_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "account_packages" ADD COLUMN "name" varchar(214) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "account_packages" ADD COLUMN "registry" varchar(512) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "account_packages" ADD COLUMN "type" varchar(16) DEFAULT 'component' NOT NULL;--> statement-breakpoint
-- Each library entry takes its name, registry and type from the version it stood for;
-- ConvertVersionedLibrary then merges the entries of one name and puts the versions in the workflows.
UPDATE "account_packages" ap SET "name" = p."spec", "registry" = p."registry", "type" = p."type" FROM "packages" p WHERE p."id" = ap."package_id";
