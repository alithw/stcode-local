ALTER TABLE problems ADD COLUMN fixed_main_code TEXT;
ALTER TABLE problems ADD COLUMN fixed_main_mode TEXT NOT NULL DEFAULT 'none';
ALTER TABLE problems ADD COLUMN preset_files_json TEXT NOT NULL DEFAULT '[]';
