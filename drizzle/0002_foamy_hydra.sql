CREATE TABLE `cast_members` (
	`id` text PRIMARY KEY NOT NULL,
	`story_id` text NOT NULL,
	`name` text NOT NULL,
	`tag` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `head_detections` (
	`id` text PRIMARY KEY NOT NULL,
	`story_id` text NOT NULL,
	`page_id` text NOT NULL,
	`kind` text DEFAULT 'head' NOT NULL,
	`box` text NOT NULL,
	`score` real NOT NULL,
	`mask_path` text NOT NULL,
	`crop_path` text NOT NULL,
	`embedding` text NOT NULL,
	`cast_id` text,
	`suggested_cast_id` text,
	`suggested_score` real,
	`ignored` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`page_id`) REFERENCES `story_pages`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cast_id`) REFERENCES `cast_members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`suggested_cast_id`) REFERENCES `cast_members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `stories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`projection` text,
	`detected_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `story_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`story_id` text NOT NULL,
	`number` integer NOT NULL,
	`image_path` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	FOREIGN KEY (`story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action
);
