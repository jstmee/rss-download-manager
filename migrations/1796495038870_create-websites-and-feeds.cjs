exports.up = (pgm) => {
    pgm.sql(`
        CREATE TABLE websites (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT websites_code_format
                CHECK (code ~ '^[a-z0-9-]{1,30}$')
        );

        CREATE TABLE feeds (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            website_id BIGINT NOT NULL
                REFERENCES websites(id) ON DELETE RESTRICT,

            code TEXT NOT NULL,
            url TEXT NOT NULL UNIQUE,
            name TEXT,

            check_interval_seconds INTEGER NOT NULL DEFAULT 300,
            enabled BOOLEAN NOT NULL DEFAULT TRUE,

            last_checked_at TIMESTAMPTZ,
            last_success_at TIMESTAMPTZ,
            next_check_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            last_error TEXT,

            consecutive_failures INTEGER NOT NULL DEFAULT 0,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT feeds_website_code_unique
                UNIQUE (website_id, code),

            CONSTRAINT feeds_code_format
                CHECK (code ~ '^[a-z0-9-]{1,20}$'),

            CONSTRAINT feeds_positive_interval
                CHECK (check_interval_seconds > 0),

            CONSTRAINT feeds_nonnegative_failures
                CHECK (consecutive_failures >= 0)
        );

        CREATE INDEX feeds_due_idx
            ON feeds (next_check_at)
            WHERE enabled = TRUE;
    `);
};

exports.down = (pgm) => {
    pgm.sql(`
        DROP TABLE feeds;
        DROP TABLE websites;
    `);
};