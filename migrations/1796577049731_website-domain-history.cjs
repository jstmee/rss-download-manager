exports.up = (pgm) => {
  pgm.sql(`
        CREATE TABLE website_domains (
            id BIGINT GENERATED ALWAYS AS IDENTITY
                PRIMARY KEY,

            website_id BIGINT NOT NULL
                REFERENCES websites(id)
                ON DELETE RESTRICT,

            domain TEXT NOT NULL UNIQUE,

            first_seen_at TIMESTAMPTZ NOT NULL
                DEFAULT NOW(),

            last_seen_at TIMESTAMPTZ NOT NULL
                DEFAULT NOW(),

            CHECK (
                domain = LOWER(domain)
                AND LENGTH(domain) BETWEEN 1 AND 253
            ),

            UNIQUE (website_id, domain)
        );


        ALTER TABLE websites
        ADD COLUMN primary_domain TEXT;


        ALTER TABLE websites
        ADD CONSTRAINT websites_primary_domain_fkey
        FOREIGN KEY (id, primary_domain)
        REFERENCES website_domains(website_id, domain)
        DEFERRABLE INITIALLY DEFERRED;


        CREATE TABLE feed_url_history (
            id BIGINT GENERATED ALWAYS AS IDENTITY
                PRIMARY KEY,

            feed_id BIGINT NOT NULL
                REFERENCES feeds(id)
                ON DELETE RESTRICT,

            url TEXT NOT NULL,

            first_seen_at TIMESTAMPTZ NOT NULL
                DEFAULT NOW(),

            last_seen_at TIMESTAMPTZ NOT NULL
                DEFAULT NOW(),

            UNIQUE (feed_id, url)
        );


        CREATE TABLE post_url_history (
            id BIGINT GENERATED ALWAYS AS IDENTITY
                PRIMARY KEY,

            post_id BIGINT NOT NULL
                REFERENCES posts(id)
                ON DELETE RESTRICT,

            url TEXT NOT NULL,

            first_seen_at TIMESTAMPTZ NOT NULL
                DEFAULT NOW(),

            last_seen_at TIMESTAMPTZ NOT NULL
                DEFAULT NOW(),

            UNIQUE (post_id, url)
        );


        ALTER TABLE posts
        ADD COLUMN current_url TEXT;


        UPDATE posts
        SET current_url = original_url;
        

        CREATE FUNCTION initialize_post_current_url()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.current_url IS NULL THEN
        NEW.current_url := NEW.original_url;
    END IF;

    RETURN NEW;
END;
$$;


CREATE TRIGGER posts_initialize_current_url
BEFORE INSERT ON posts
FOR EACH ROW
EXECUTE FUNCTION initialize_post_current_url();

        ALTER TABLE posts
        ALTER COLUMN current_url SET NOT NULL;


        INSERT INTO feed_url_history (
            feed_id,
            url
        )
        SELECT id, url
        FROM feeds;


        INSERT INTO post_url_history (
            post_id,
            url
        )
        SELECT id, original_url
        FROM posts;


        CREATE INDEX feed_url_history_url_idx
        ON feed_url_history(url);


        CREATE INDEX post_url_history_url_idx
        ON post_url_history(url);


        CREATE FUNCTION track_feed_url_history()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO feed_url_history (
        feed_id,
        url
    )
    VALUES (
        NEW.id,
        NEW.url
    )
    ON CONFLICT (feed_id, url)
    DO UPDATE SET
        last_seen_at = NOW();

    RETURN NEW;
END;
$$;


CREATE TRIGGER feeds_track_url_history
AFTER INSERT OR UPDATE OF url ON feeds
FOR EACH ROW
EXECUTE FUNCTION track_feed_url_history();


CREATE FUNCTION track_post_url_history()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO post_url_history (
        post_id,
        url
    )
    VALUES (
        NEW.id,
        NEW.current_url
    )
    ON CONFLICT (post_id, url)
    DO UPDATE SET
        last_seen_at = NOW();

    RETURN NEW;
END;
$$;


CREATE TRIGGER posts_track_url_history
AFTER INSERT OR UPDATE OF current_url ON posts
FOR EACH ROW
EXECUTE FUNCTION track_post_url_history();
    `);
};

exports.down = false;
