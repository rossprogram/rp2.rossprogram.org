DROP INDEX IF EXISTS `application_applicant_idx`;--> statement-breakpoint
ALTER TABLE `application` ADD `term` text DEFAULT 'fall-2026' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `application_applicant_term_idx` ON `application` (`applicant_user_id`,`term`);