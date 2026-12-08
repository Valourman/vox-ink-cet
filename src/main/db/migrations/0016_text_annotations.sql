CREATE TABLE IF NOT EXISTS `text_annotations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`paper_ref` text NOT NULL,
	`paper_title` text,
	`start_offset` integer NOT NULL,
	`end_offset` integer NOT NULL,
	`quote_text` text NOT NULL,
	`color` text DEFAULT 'amber' NOT NULL,
	`note` text,
	`translation` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_text_ann_target` ON `text_annotations` (`target_type`,`target_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_text_ann_paper` ON `text_annotations` (`paper_ref`,`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_text_ann_color` ON `text_annotations` (`color`,`updated_at`);
