exports.up = pgm => pgm.sql('ALTER TABLE download_jobs ADD COLUMN is_redownload boolean NOT NULL DEFAULT false');
exports.down = pgm => pgm.sql('ALTER TABLE download_jobs DROP COLUMN is_redownload');
