ALTER TABLE `events` ADD `auto_moderation` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `photos` ADD `brightness` integer;--> statement-breakpoint
ALTER TABLE `photos` ADD `contrast` integer;--> statement-breakpoint
ALTER TABLE `photos` ADD `nudity` integer;--> statement-breakpoint
ALTER TABLE `photos` ADD `nudity_check` text;--> statement-breakpoint
ALTER TABLE `photos` ADD `held` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `photos` ADD `reviewed_at` integer;--> statement-breakpoint
CREATE INDEX `photos_duplicate_idx` ON `photos` (`duplicate_of`);--> statement-breakpoint
CREATE INDEX `photos_nudity_check_idx` ON `photos` (`nudity_check`);