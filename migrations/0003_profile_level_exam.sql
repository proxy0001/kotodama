-- Learner settings (docs/01 §7.5): starting level and optional exam date
ALTER TABLE learner_profile ADD COLUMN start_level TEXT NOT NULL DEFAULT 'auto'; -- auto | zero | kana
ALTER TABLE learner_profile ADD COLUMN exam_date TEXT;                           -- YYYY-MM-DD or NULL
