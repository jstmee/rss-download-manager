exports.up = pgm => pgm.sql(`
ALTER TABLE posts ADD COLUMN manual_reserved_at timestamptz;
CREATE FUNCTION clear_manual_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status <> 'pending' THEN NEW.manual_reserved_at := NULL; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER clear_manual_reservation BEFORE UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION clear_manual_reservation();
`);
exports.down = pgm => pgm.sql(`DROP TRIGGER clear_manual_reservation ON posts; DROP FUNCTION clear_manual_reservation(); ALTER TABLE posts DROP COLUMN manual_reserved_at;`);
