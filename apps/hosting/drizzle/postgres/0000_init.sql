CREATE TABLE "account_packages" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"package_id" varchar(36) NOT NULL,
	"token" varchar(512),
	CONSTRAINT "account_packages_user_package_unique" UNIQUE("user_id","package_id")
);
--> statement-breakpoint
CREATE TABLE "credentials" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"type" varchar(64) NOT NULL,
	"name" varchar(100) NOT NULL,
	"data" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "default_package_offers" (
	"user_id" varchar(36) NOT NULL,
	"name" varchar(214) NOT NULL,
	"offered_at" timestamp with time zone NOT NULL,
	CONSTRAINT "default_package_offers_user_id_name_pk" PRIMARY KEY("user_id","name")
);
--> statement-breakpoint
CREATE TABLE "driver_pair_token" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"pair_token" varchar(64),
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drivers" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"refresh_token" varchar(64),
	"refresh_token_expires_at" timestamp with time zone,
	"device_name" varchar(255),
	"device_user" varchar(255),
	"name" varchar(100) NOT NULL,
	CONSTRAINT "drivers_refresh_token_unique" UNIQUE("refresh_token")
);
--> statement-breakpoint
CREATE TABLE "package_links" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"package_id" varchar(36),
	"account_package_id" varchar(36),
	"origin" varchar(16) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "packages" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"name" varchar(214) NOT NULL,
	"spec" varchar(214) NOT NULL,
	"version" varchar(256) NOT NULL,
	"author" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"type" varchar(16) NOT NULL,
	"schema" jsonb NOT NULL,
	"registry" varchar(512) NOT NULL,
	"platform" varchar(32) NOT NULL,
	CONSTRAINT "packages_spec_version_unique" UNIQUE("spec","version")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"username" varchar(30) NOT NULL,
	"email" varchar(254) NOT NULL,
	"password" varchar(255) NOT NULL,
	"has_password" boolean DEFAULT true NOT NULL,
	"avatar_url" text,
	"refresh_token" varchar(64),
	"refresh_token_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username"),
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_refresh_token_unique" UNIQUE("refresh_token")
);
--> statement-breakpoint
CREATE TABLE "workflow_components" (
	"workflow_id" varchar(36) NOT NULL,
	"package_link_id" varchar(36) NOT NULL,
	CONSTRAINT "workflow_components_workflow_id_package_link_id_pk" PRIMARY KEY("workflow_id","package_link_id")
);
--> statement-breakpoint
CREATE TABLE "workflow_files" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"workflow_id" varchar(36) NOT NULL,
	"name" varchar(255) NOT NULL,
	"mime" varchar(127) NOT NULL,
	"size" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workflows" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"data" jsonb NOT NULL,
	"collab_state" "bytea",
	"board_id" varchar(36) NOT NULL,
	"platform" varchar(32) NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_packages" ADD CONSTRAINT "account_packages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_packages" ADD CONSTRAINT "account_packages_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "default_package_offers" ADD CONSTRAINT "default_package_offers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_pair_token" ADD CONSTRAINT "driver_pair_token_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_links" ADD CONSTRAINT "package_links_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_links" ADD CONSTRAINT "package_links_account_package_id_account_packages_id_fk" FOREIGN KEY ("account_package_id") REFERENCES "public"."account_packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_components" ADD CONSTRAINT "workflow_components_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_components" ADD CONSTRAINT "workflow_components_package_link_id_package_links_id_fk" FOREIGN KEY ("package_link_id") REFERENCES "public"."package_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_files" ADD CONSTRAINT "workflow_files_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;