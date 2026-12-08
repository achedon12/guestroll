ALTER TABLE `events` ADD `guest_captions` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `photos` ADD `caption` text;--> statement-breakpoint
ALTER TABLE `photos` ADD `caption_status` text;