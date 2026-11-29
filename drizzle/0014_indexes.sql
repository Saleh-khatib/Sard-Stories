CREATE INDEX `head_detections_page` ON `head_detections` (`page_id`);--> statement-breakpoint
CREATE INDEX `head_detections_story` ON `head_detections` (`story_id`);--> statement-breakpoint
CREATE INDEX `instances_scene` ON `instances` (`scene_id`);--> statement-breakpoint
CREATE INDEX `order_scenes_order` ON `order_scenes` (`order_id`);--> statement-breakpoint
CREATE INDEX `scene_renders_order` ON `scene_renders` (`order_id`,`instance_id`);--> statement-breakpoint
CREATE INDEX `scene_results_order_scene` ON `scene_results` (`order_id`,`scene_id`);--> statement-breakpoint
CREATE INDEX `story_pages_story` ON `story_pages` (`story_id`);--> statement-breakpoint
CREATE INDEX `story_texts_page` ON `story_texts` (`page_id`);