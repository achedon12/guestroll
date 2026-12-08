CREATE TABLE `souvenir_photos` (
	`event_id` text NOT NULL,
	`photo_id` text NOT NULL,
	`position` integer NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	`source` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`event_id`, `photo_id`),
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `souvenir_photos_event_idx` ON `souvenir_photos` (`event_id`,`position`);--> statement-breakpoint
CREATE INDEX `souvenir_photos_photo_idx` ON `souvenir_photos` (`photo_id`);--> statement-breakpoint
ALTER TABLE `events` ADD `souvenir_generated_at` integer;--> statement-breakpoint
ALTER TABLE `events` ADD `souvenir_published_at` integer;--> statement-breakpoint
ALTER TABLE `events` ADD `souvenir_message` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `souvenir_auto_send` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `souvenir_size` integer DEFAULT 40 NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `souvenir_videos` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `outbox` ADD `share_id` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `souvenir` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `share_links` ADD `password_sealed` text;