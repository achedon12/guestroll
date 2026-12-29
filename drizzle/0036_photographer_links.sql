CREATE TABLE `upload_links` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`token` text NOT NULL,
	`credit` text NOT NULL,
	`hold_for_review` integer DEFAULT false NOT NULL,
	`expires_at` integer,
	`revoked_at` integer,
	`last_used_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `upload_links_token_unique` ON `upload_links` (`token`);--> statement-breakpoint
CREATE INDEX `upload_links_event_idx` ON `upload_links` (`event_id`);