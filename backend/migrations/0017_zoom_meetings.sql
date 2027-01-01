CREATE TABLE `zoom_join_click` (
	`id` text PRIMARY KEY NOT NULL,
	`application_id` text NOT NULL,
	`occurrence_id` text NOT NULL,
	`clicked_at` integer DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)) NOT NULL,
	FOREIGN KEY (`application_id`) REFERENCES `application`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`occurrence_id`) REFERENCES `session_occurrence`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `zoom_join_click_occurrence_idx` ON `zoom_join_click` (`occurrence_id`);--> statement-breakpoint
CREATE TABLE `zoom_meeting` (
	`id` text PRIMARY KEY NOT NULL,
	`section_id` text NOT NULL,
	`kind` text NOT NULL,
	`zoom_meeting_id` text NOT NULL,
	`host_zoom_user_id` text NOT NULL,
	`host_email` text NOT NULL,
	`join_url` text NOT NULL,
	`duration_minutes` integer NOT NULL,
	`created_at` integer DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)) NOT NULL,
	FOREIGN KEY (`section_id`) REFERENCES `section`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `zoom_meeting_section_kind_idx` ON `zoom_meeting` (`section_id`,`kind`);--> statement-breakpoint
CREATE UNIQUE INDEX `zoom_meeting_zoom_id_idx` ON `zoom_meeting` (`zoom_meeting_id`);--> statement-breakpoint
CREATE TABLE `zoom_registrant` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`application_id` text NOT NULL,
	`registrant_id` text NOT NULL,
	`join_url` text NOT NULL,
	`approved_at` integer,
	`created_at` integer DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)) NOT NULL,
	FOREIGN KEY (`meeting_id`) REFERENCES `zoom_meeting`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`application_id`) REFERENCES `application`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `zoom_registrant_once_idx` ON `zoom_registrant` (`meeting_id`,`application_id`);--> statement-breakpoint
ALTER TABLE `session_occurrence` ADD `zoom_occurrence_id` text;