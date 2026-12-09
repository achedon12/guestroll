CREATE TABLE `library_sync_items` (
	`destination` text NOT NULL,
	`photo_id` text NOT NULL,
	`event_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`last_error` text,
	`remote_id` text,
	`sent_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`destination`, `photo_id`),
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `library_sync_items_due_idx` ON `library_sync_items` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `library_sync_items_event_idx` ON `library_sync_items` (`event_id`,`destination`,`status`);--> statement-breakpoint
CREATE TABLE `library_sync_targets` (
	`event_id` text NOT NULL,
	`destination` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`auto` integer DEFAULT true NOT NULL,
	`scope` text DEFAULT 'visible' NOT NULL,
	`videos` integer DEFAULT true NOT NULL,
	`album` text DEFAULT '' NOT NULL,
	`remote_album_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`event_id`, `destination`),
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
