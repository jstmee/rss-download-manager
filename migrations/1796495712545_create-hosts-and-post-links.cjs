exports.up = (pgm) => {
    pgm.sql(`
        CREATE TABLE hosts (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,

            enabled BOOLEAN NOT NULL DEFAULT TRUE,
            automatic_download_enabled BOOLEAN NOT NULL DEFAULT FALSE,
            priority INTEGER NOT NULL DEFAULT 100,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT hosts_code_format
                CHECK (code ~ '^[a-z0-9-]{1,50}$'),

            CONSTRAINT hosts_name_not_empty
                CHECK (BTRIM(name) <> ''),

            CONSTRAINT hosts_valid_priority
                CHECK (priority >= 0)
        );

        CREATE TABLE host_domains (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            host_id BIGINT NOT NULL
                REFERENCES hosts(id) ON DELETE RESTRICT,

            domain TEXT NOT NULL UNIQUE,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT host_domains_lowercase
                CHECK (domain = LOWER(domain)),

            CONSTRAINT host_domains_not_empty
                CHECK (BTRIM(domain) <> '')
        );

        CREATE TABLE post_links (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            post_id BIGINT NOT NULL
                REFERENCES posts(id) ON DELETE RESTRICT,

            host_id BIGINT
                REFERENCES hosts(id) ON DELETE RESTRICT,

            url TEXT NOT NULL,
            hostname TEXT NOT NULL,

            position INTEGER NOT NULL DEFAULT 0,

            status TEXT NOT NULL DEFAULT 'unknown',

            last_checked_at TIMESTAMPTZ,
            last_error_code TEXT,
            last_error_message TEXT,

            failure_count INTEGER NOT NULL DEFAULT 0,

            first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT post_links_unique
                UNIQUE (post_id, url),

            CONSTRAINT post_links_valid_status
                CHECK (status IN (
                    'unknown',
                    'available',
                    'dead',
                    'disabled'
                )),

            CONSTRAINT post_links_valid_position
                CHECK (position >= 0),

            CONSTRAINT post_links_valid_failures
                CHECK (failure_count >= 0),

            CONSTRAINT post_links_url_not_empty
                CHECK (BTRIM(url) <> ''),

            CONSTRAINT post_links_hostname_not_empty
                CHECK (BTRIM(hostname) <> ''),

            CONSTRAINT post_links_hostname_lowercase
                CHECK (hostname = LOWER(hostname)),

            CONSTRAINT post_links_valid_seen_dates
                CHECK (last_seen_at >= first_seen_at)
        );

        CREATE INDEX host_domains_host_idx
            ON host_domains (host_id);

        CREATE INDEX post_links_host_idx
            ON post_links (host_id);

        CREATE INDEX post_links_url_idx
            ON post_links (url);

        CREATE INDEX post_links_unknown_host_idx
            ON post_links (hostname)
            WHERE host_id IS NULL;

        CREATE INDEX post_links_post_position_idx
            ON post_links (post_id, position, id);

        CREATE INDEX post_links_dead_idx
            ON post_links (post_id)
            WHERE status = 'dead';
    `);
};

exports.down = (pgm) => {
    pgm.sql(`
        DROP TABLE post_links;
        DROP TABLE host_domains;
        DROP TABLE hosts;
    `);
};