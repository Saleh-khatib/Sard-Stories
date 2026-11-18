-- Stories created before the history log existed get their "created" entry, so the Library feed and each story's history start at the beginning.
INSERT INTO `story_events` (`story_id`, `story_name`, `at`, `actor`, `action`, `version`, `summary`)
SELECT s.`id`, s.`name`, s.`created_at`, 'operator', 'created', 1, 'Created (before the history log was kept)'
FROM `stories` s
WHERE NOT EXISTS (SELECT 1 FROM `story_events` e WHERE e.`story_id` = s.`id`);
