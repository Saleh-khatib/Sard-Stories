CREATE TABLE `story_texts` (
	`id` text PRIMARY KEY NOT NULL,
	`story_id` text NOT NULL,
	`page_id` text NOT NULL,
	`style` text NOT NULL,
	`text` text NOT NULL,
	`text_ar` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`page_id`) REFERENCES `story_pages`(`id`) ON UPDATE no action ON DELETE no action
);
