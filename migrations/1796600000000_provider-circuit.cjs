exports.up = pgm => pgm.sql(`ALTER TABLE hosts
 ADD COLUMN circuit_state text NOT NULL DEFAULT 'closed' CHECK (circuit_state IN ('closed','open','half_open','paused')),
 ADD COLUMN circuit_failures integer NOT NULL DEFAULT 0 CHECK (circuit_failures >= 0),
 ADD COLUMN circuit_cooldown integer NOT NULL DEFAULT 300 CHECK (circuit_cooldown BETWEEN 300 AND 1800),
 ADD COLUMN circuit_until timestamptz,
 ADD COLUMN circuit_trial uuid,
 ADD COLUMN circuit_reason text,
 ADD CONSTRAINT host_circuit_shape CHECK ((circuit_state='open')=(circuit_until IS NOT NULL) AND (circuit_state='half_open')=(circuit_trial IS NOT NULL));`);
exports.down = pgm => pgm.sql(`ALTER TABLE hosts DROP CONSTRAINT host_circuit_shape, DROP COLUMN circuit_state, DROP COLUMN circuit_failures, DROP COLUMN circuit_cooldown, DROP COLUMN circuit_until, DROP COLUMN circuit_trial, DROP COLUMN circuit_reason;`);
