CREATE TABLE IF NOT EXISTS `listening_loop_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`paper_id` integer NOT NULL REFERENCES `papers`(`id`) ON DELETE CASCADE,
	`section` text NOT NULL,
	`start_ms` integer NOT NULL,
	`end_ms` integer NOT NULL,
	`excerpt_en` text NOT NULL,
	`excerpt_zh` text,
	`loop_count` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_loop_hist_updated` ON `listening_loop_history` (`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_loop_hist_paper` ON `listening_loop_history` (`paper_id`, `start_ms`, `end_ms`);
