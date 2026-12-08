CREATE TABLE IF NOT EXISTS `word_lookup_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`word` text NOT NULL,
	`word_lower` text NOT NULL UNIQUE,
	`phonetic` text,
	`definition` text NOT NULL,
	`lookup_count` integer DEFAULT 1 NOT NULL,
	`last_source_type` text,
	`last_source_id` integer,
	`last_context_en` text,
	`last_context_zh` text,
	`first_looked_at` text NOT NULL,
	`last_looked_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_word_lookup_freq` ON `word_lookup_log` (`lookup_count`,`last_looked_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_word_lookup_recent` ON `word_lookup_log` (`last_looked_at`);
