ALTER TABLE `cast_members` ADD `gender` text;--> statement-breakpoint
ALTER TABLE `cast_members` ADD `allowed_genders` text DEFAULT '["boy","girl"]' NOT NULL;--> statement-breakpoint
ALTER TABLE `cast_members` ADD `name_max_length` integer;--> statement-breakpoint
ALTER TABLE `cast_members` ADD `personalise` text;--> statement-breakpoint
ALTER TABLE `story_texts` ADD `plain_names` text DEFAULT '[]' NOT NULL;