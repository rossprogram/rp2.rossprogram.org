CREATE TABLE `zoom_attendance` (
	`id` text PRIMARY KEY NOT NULL,
	`occurrence_id` text NOT NULL,
	`application_id` text,
	`zoom_instance_uuid` text NOT NULL,
	`participant_name` text NOT NULL,
	`joined_at` integer NOT NULL,
	`left_at` integer NOT NULL,
	`seconds` integer NOT NULL,
	FOREIGN KEY (`occurrence_id`) REFERENCES `session_occurrence`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`application_id`) REFERENCES `application`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `zoom_attendance_occurrence_idx` ON `zoom_attendance` (`occurrence_id`);--> statement-breakpoint
CREATE INDEX `zoom_attendance_application_idx` ON `zoom_attendance` (`application_id`);