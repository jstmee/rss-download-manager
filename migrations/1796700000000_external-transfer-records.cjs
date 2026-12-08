exports.up = pgm => pgm.sql(`CREATE TABLE external_transfer_records (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 download_file_id bigint NOT NULL REFERENCES download_files(id) ON DELETE RESTRICT,
 destination text NOT NULL CHECK (btrim(destination) <> ''),
 reference text,
 recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX external_transfer_file_idx ON external_transfer_records(download_file_id);`);
exports.down = pgm => pgm.sql('DROP TABLE external_transfer_records');
