ALTER TABLE `events` ADD `guest_captions` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `photos` ADD `caption` text;--> statement-breakpoint
ALTER TABLE `photos` ADD `caption_status` text;--> statement-breakpoint
ALTER TABLE `photos` ADD `caption_by_host` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Events that existed before captions keep what their guests see: off. New events start with them on.
UPDATE `events` SET `guest_captions` = false;
