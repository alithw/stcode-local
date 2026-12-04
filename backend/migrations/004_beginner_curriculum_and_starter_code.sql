ALTER TABLE problems ADD COLUMN starter_code TEXT;
ALTER TABLE lessons ADD COLUMN lesson_type TEXT NOT NULL DEFAULT 'practice';
