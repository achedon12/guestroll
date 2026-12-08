CREATE TABLE `photo_reactions` (
	`photo_id` text NOT NULL,
	`event_id` text NOT NULL,
	`guest_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photo_reactions_photo_guest_idx` ON `photo_reactions` (`photo_id`,`guest_id`);--> statement-breakpoint
CREATE INDEX `photo_reactions_event_idx` ON `photo_reactions` (`event_id`,`guest_id`);--> statement-breakpoint
ALTER TABLE `events` ADD `guest_reactions` integer DEFAULT true NOT NULL;