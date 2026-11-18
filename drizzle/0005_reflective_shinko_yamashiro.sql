CREATE TABLE `story_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`story_id` text NOT NULL,
	`story_name` text NOT NULL,
	`at` text NOT NULL,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`version` integer,
	`summary` text NOT NULL,
	`data` text
);
--> statement-breakpoint
CREATE TABLE `story_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`story_id` text NOT NULL,
	`number` integer,
	`kind` text NOT NULL,
	`snapshot` text NOT NULL,
	`assets_dir` text NOT NULL,
	`based_on` integer,
	`actor` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `story_versions_story_number` ON `story_versions` (`story_id`,`number`);--> statement-breakpoint
ALTER TABLE `cast_members` ADD `role` text;--> statement-breakpoint
ALTER TABLE `instances` ADD `cast_id` text;--> statement-breakpoint
ALTER TABLE `instances` ADD `anchor` text;--> statement-breakpoint
ALTER TABLE `instances` ADD `visible_features` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `story_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `story_version` integer;--> statement-breakpoint
ALTER TABLE `scenes` ADD `story_version_id` text;--> statement-breakpoint
ALTER TABLE `stories` ADD `status` text DEFAULT 'draft' NOT NULL;--> statement-breakpoint
ALTER TABLE `stories` ADD `current_version` integer;--> statement-breakpoint
ALTER TABLE `stories` ADD `draft_version` integer DEFAULT 1;--> statement-breakpoint
ALTER TABLE `stories` ADD `draft_step` text;--> statement-breakpoint
ALTER TABLE `stories` ADD `settings` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `stories` ADD `updated_at` text;--> statement-breakpoint
ALTER TABLE `story_pages` ADD `no_characters` integer DEFAULT false NOT NULL;