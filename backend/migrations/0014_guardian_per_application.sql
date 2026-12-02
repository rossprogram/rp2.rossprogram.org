DROP INDEX IF EXISTS `guardian_link_applicant_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `guardian_link_pair_idx` ON `guardian_link` (`applicant_user_id`,`guardian_user_id`);--> statement-breakpoint
ALTER TABLE `application` ADD `guardian_user_id` text REFERENCES user(id);--> statement-breakpoint
-- Every existing application belongs to the one guardian its student had.
UPDATE `application` SET `guardian_user_id` = (
  SELECT `guardian_user_id` FROM `guardian_link`
  WHERE `guardian_link`.`applicant_user_id` = `application`.`applicant_user_id`
);
