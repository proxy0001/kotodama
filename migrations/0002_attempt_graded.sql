-- Freeze the graded result shown to the model at first grading (keeps message history byte-stable for prompt caching)
ALTER TABLE attempts ADD COLUMN graded TEXT;
