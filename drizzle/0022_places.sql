DROP INDEX `spots_event_idx`;--> statement-breakpoint
ALTER TABLE `spots` ADD `position` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `spots` SET `position` = (SELECT count(*) FROM `spots` AS `s` WHERE `s`.`event_id` = `spots`.`event_id` AND (`s`.`created_at` < `spots`.`created_at` OR (`s`.`created_at` = `spots`.`created_at` AND (`s`.`label` < `spots`.`label` OR (`s`.`label` = `spots`.`label` AND `s`.`id` < `spots`.`id`)))));--> statement-breakpoint
CREATE INDEX `spots_event_idx` ON `spots` (`event_id`,`position`);--> statement-breakpoint
ALTER TABLE `messages` ADD `spot_id` text REFERENCES spots(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `messages_spot_idx` ON `messages` (`spot_id`);
