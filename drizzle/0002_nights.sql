CREATE TABLE `night_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`night_id` integer NOT NULL,
	`player_id` integer NOT NULL,
	`kind` text NOT NULL,
	`cents` integer NOT NULL,
	`by_email` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`night_id`) REFERENCES `nights`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `nights` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`group_id` integer NOT NULL,
	`number` integer NOT NULL,
	`started_at` integer DEFAULT (unixepoch()) NOT NULL,
	`ended_at` integer,
	`started_by` text NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `nights_one_open` ON `nights` (`group_id`) WHERE "nights"."ended_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `nights_group_id_number_unique` ON `nights` (`group_id`,`number`);--> statement-breakpoint
ALTER TABLE `entries` ADD `night_id` integer REFERENCES nights(id);