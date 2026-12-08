exports.up = (pgm) => {
    pgm.sql(`
        CREATE TABLE post_status_history (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            post_id BIGINT NOT NULL
                REFERENCES posts(id) ON DELETE RESTRICT,

            previous_status TEXT,

            new_status TEXT NOT NULL,

            change_source TEXT NOT NULL,

            reason_code TEXT,

            reason_message TEXT,

            details JSONB NOT NULL DEFAULT '{}'::jsonb,

            changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT post_status_history_valid_previous
                CHECK (previous_status IN (
                    'pending',
                    'completed',
                    'ignored'
                )),

            CONSTRAINT post_status_history_valid_new
                CHECK (new_status IN (
                    'pending',
                    'completed',
                    'ignored'
                )),

            CONSTRAINT post_status_history_status_changed
                CHECK (
                    previous_status IS DISTINCT FROM new_status
                ),

            CONSTRAINT post_status_history_valid_source
                CHECK (change_source IN (
                    'rss',
                    'manual',
                    'automatic',
                    'recovery',
                    'migration',
                    'system'
                )),

            CONSTRAINT post_status_history_valid_details
                CHECK (jsonb_typeof(details) = 'object')
        );

        CREATE INDEX post_status_history_post_idx
            ON post_status_history (
                post_id,
                changed_at DESC,
                id DESC
            );

        CREATE INDEX post_status_history_status_idx
            ON post_status_history (
                new_status,
                changed_at DESC
            );

        CREATE INDEX post_status_history_source_idx
            ON post_status_history (
                change_source,
                changed_at DESC
            );
    `);
};

exports.down = (pgm) => {
    pgm.sql(`
        DROP TABLE post_status_history;
    `);
};