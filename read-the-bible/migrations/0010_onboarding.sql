-- What the first-visit walkthrough came to, kept on the reader so it can be
-- read straight off the table:
--   NULL        never started it (or bounced before the sheet rose)
--   'seen'      started it and walked away without answering
--   'completed' reached the last step
--   'skipped'   chose to skip
-- Only 'completed' and 'skipped' are answers; a 'seen' reader is offered the
-- walkthrough again on their next visit.
ALTER TABLE readers ADD COLUMN onboarding TEXT;
