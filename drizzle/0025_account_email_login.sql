-- Sign-in moves to the email address. A new address an account asks for waits
-- in `pending_email` until the link sent to it is opened; an account created by
-- single sign-on has no usable password (`password_login` false; existing
-- accounts keep true: whoever knows the password may still use it).
ALTER TABLE `accounts` ADD `pending_email` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `email_token_hash` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `email_token_expires_at` integer;--> statement-breakpoint
ALTER TABLE `accounts` ADD `password_login` integer DEFAULT true NOT NULL;--> statement-breakpoint
-- Addresses are stored trimmed and lowercase, one account per address.
UPDATE `accounts` SET `email` = NULLIF(lower(trim(`email`, ' ' || char(9, 10, 13))), '');--> statement-breakpoint
-- Two accounts sharing an address: nothing is deleted. The oldest account keeps it;
-- the others lose it (and keep signing in with their username until they add another).
-- Which ones, for the startup log (see bootstrapAdmin), which removes this setting.
INSERT OR REPLACE INTO `settings` (`key`, `value`)
SELECT 'accounts_email_cleared', json_group_array(json_object('username', a.`username`, 'email', a.`email`))
FROM `accounts` a
WHERE a.`email` IS NOT NULL AND EXISTS (
	SELECT 1 FROM `accounts` b
	WHERE b.`email` = a.`email` AND (b.`created_at` < a.`created_at` OR (b.`created_at` = a.`created_at` AND b.`rowid` < a.`rowid`))
);--> statement-breakpoint
UPDATE `accounts` SET `email` = NULL
WHERE `email` IS NOT NULL AND EXISTS (
	SELECT 1 FROM `accounts` b
	WHERE b.`email` = `accounts`.`email` AND (b.`created_at` < `accounts`.`created_at` OR (b.`created_at` = `accounts`.`created_at` AND b.`rowid` < `accounts`.`rowid`))
);--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_email_unique` ON `accounts` (`email`) WHERE "accounts"."email" is not null;