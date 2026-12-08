-- Sign-in moves to the email address: stored trimmed and lowercase, one account per address.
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
CREATE UNIQUE INDEX `accounts_email_unique` ON `accounts` (`email`) WHERE `email` IS NOT NULL;
