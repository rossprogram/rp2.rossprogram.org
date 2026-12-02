CREATE TABLE `marketing_consent_event` (
	`id` text PRIMARY KEY NOT NULL,
	`subject_user_id` text NOT NULL,
	`subject_kind` text NOT NULL,
	`kind` text NOT NULL,
	`wording_version` text,
	`given_by_user_id` text NOT NULL,
	`application_id` text,
	`at` integer DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)) NOT NULL,
	`ip` text,
	`user_agent` text,
	FOREIGN KEY (`subject_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`given_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`application_id`) REFERENCES `application`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `marketing_consent_subject_idx` ON `marketing_consent_event` (`subject_user_id`,`subject_kind`);