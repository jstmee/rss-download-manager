const {
    test,
    before,
    after,
    afterEach
} = require("node:test");

const assert = require("node:assert/strict");

const {
    setTimeout: sleep
} = require("node:timers/promises");

const {
    randomUUID
} = require("node:crypto");


const {
    verifyTestDatabase,
    createFixture
} = require("./helpers");

const pool = require("../../src/database/pool");

const {
    withTransaction,
    withRetryableTransaction,
    isRetryableTransactionError
} = require("../../src/database/transaction");

const posts = require(
    "../../src/database/repositories/posts"
);

const links = require(
    "../../src/database/repositories/links"
);

const downloads = require(
    "../../src/database/repositories/downloads"
);

const history = require(
    "../../src/database/repositories/history"
);

const {
    ingestRssPost
} = require(
    "../../src/database/services/rssIngestion"
);

const {
    startJobHeartbeat
} = require(
    "../../src/worker/heartbeat"
);


const fixtures = [];


before(async () => {
    await verifyTestDatabase();
});


after(async () => {
    await pool.end();
});


async function createCommittedFixture() {
    const fixture = await withTransaction(
        db => createFixture(db)
    );

    fixtures.push(fixture);

    return fixture;
}


async function createCommittedPost(fixture) {
    const result = await posts.upsertPost(
        fixture.postData
    );

    return result.post;
}


async function createQueuedJob(fixture) {
    const post = await createCommittedPost(
        fixture
    );

    const result = await downloads.createDownloadJob({
        postId: post.id,
        hostId: fixture.postData.hostId ??
            fixture.host?.id ??
            fixture.hostId,
        priority: 0
    });

    return {
        post,
        job: result.job
    };
}


async function expireLease(jobId) {
    await pool.query(
        `
        UPDATE download_jobs

        SET
            claimed_at =
                clock_timestamp() - INTERVAL '3 minutes',

            heartbeat_at =
                clock_timestamp() - INTERVAL '3 minutes',

            lease_expires_at =
                clock_timestamp() - INTERVAL '1 minute'

        WHERE id = $1
        `,
        [jobId]
    );
}


afterEach(async () => {
    await verifyTestDatabase();

    for (const fixture of fixtures) {
        const websiteId =
            fixture.postData.websiteId;

        const hostId =
            fixture.postData.hostId ??
            fixture.host?.id ??
            fixture.hostId;

        await withTransaction(async db => {
            const postIds = `
                SELECT id
                FROM posts
                WHERE website_id = $1
            `;

            const jobIds = `
                SELECT id
                FROM download_jobs
                WHERE post_id IN (${postIds})
            `;

            await db.query(
                `
                DELETE FROM download_attempts
                WHERE job_id IN (${jobIds})
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM storage_operations
                WHERE post_id IN (${postIds})
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM file_locations
                WHERE download_file_id IN (
                    SELECT id
                    FROM download_files
                    WHERE post_id IN (${postIds})
                )
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM download_files
                WHERE post_id IN (${postIds})
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM download_jobs
                WHERE post_id IN (${postIds})
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM post_links
                WHERE post_id IN (${postIds})
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM post_status_history
                WHERE post_id IN (${postIds})
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM post_feeds
                WHERE post_id IN (${postIds})
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM post_url_history
                WHERE post_id IN (${postIds})
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM posts
                WHERE website_id = $1
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM feed_url_history
                WHERE feed_id IN (SELECT id FROM feeds WHERE website_id = $1)
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM feeds
                WHERE website_id = $1
                `,
                [websiteId]
            );

            await db.query(
                `
                UPDATE websites SET primary_domain = NULL WHERE id = $1
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM website_domains WHERE website_id = $1
                `,
                [websiteId]
            );

            await db.query(
                `
                DELETE FROM websites
                WHERE id = $1
                `,
                [websiteId]
            );

            if (hostId) {
                await db.query(
                    `
                    DELETE FROM host_domains
                    WHERE host_id = $1
                    `,
                    [hostId]
                );

                await db.query(
                    `
                    DELETE FROM hosts
                    WHERE id = $1
                    `,
                    [hostId]
                );
            }
        });
    }

    fixtures.length = 0;
});


test(
    "Concurrent RSS discovery creates only one post",
    async () => {
        const fixture =
            await createCommittedFixture();

        const postData = {
            ...fixture.postData,

            externalPostId: "987654",

            uniqueId:
                fixture.postData.uniqueId +
                "-concurrent-discovery"
        };

        const results = await Promise.all(
            Array.from(
                { length: 4 },
                () => ingestRssPost({
                    ...postData,

                    links: [
                        "https://example.com/file-a",
                        "https://example.com/file-b"
                    ]
                })
            )
        );

        const ids = new Set(
            results.map(result => result.post.id)
        );

        assert.equal(ids.size, 1);

        assert.equal(
            results.filter(
                result => result.isNew
            ).length,
            1
        );

        const savedLinks =
            await links.listPostLinks(
                results[0].post.id
            );

        assert.equal(savedLinks.length, 2);
    }
);

test(
    "Concurrent RSS updates preserve different new links",
    async () => {
        const fixture =
            await createCommittedFixture();

        const results = await Promise.all([
            ingestRssPost({
                ...fixture.postData,
                links: [
                    "https://example.com/file-a",
                    "https://example.com/file-b"
                ]
            }),

            ingestRssPost({
                ...fixture.postData,
                links: [
                    "https://example.com/file-b",
                    "https://example.com/file-c"
                ]
            })
        ]);

        assert.equal(
            results[0].post.id,
            results[1].post.id
        );

        const savedLinks =
            await links.listPostLinks(
                results[0].post.id
            );

        assert.equal(savedLinks.length, 3);
    }
);


test(
    "Failed RSS ingestion rolls back the new post",
    async () => {
        const fixture =
            await createCommittedFixture();

        const postData = {
            ...fixture.postData,

            externalPostId: "987655",

            uniqueId:
                fixture.postData.uniqueId +
                "-rollback-test"
        };

        const before = await pool.query(
            `
            SELECT id
            FROM posts
            WHERE unique_id = $1
            `,
            [postData.uniqueId]
        );

        assert.equal(before.rowCount, 0);

        await assert.rejects(
            ingestRssPost({
                ...postData,

                links: [
                    "https://example.com/valid",
                    "invalid-url"
                ]
            })
        );

        const result = await pool.query(
            `
            SELECT id
            FROM posts
            WHERE unique_id = $1
            `,
            [postData.uniqueId]
        );

        assert.equal(result.rowCount, 0);
    }
);


test(
    "Two workers cannot claim the same job",
    async () => {
        const fixture =
            await createCommittedFixture();

        const { job } =
            await createQueuedJob(fixture);

        const results = await Promise.all([
            downloads.claimNextDownloadJob(
                "worker-a"
            ),

            downloads.claimNextDownloadJob(
                "worker-b"
            )
        ]);

        const claimed = results.filter(Boolean);

        assert.equal(claimed.length, 1);

        assert.equal(
            claimed[0].id,
            job.id
        );

        assert.ok(claimed[0].claim_token);
    }
);


test(
    "Worker skips a post locked by another transaction",
    async () => {
        const fixture =
            await createCommittedFixture();

        const { post } =
            await createQueuedJob(fixture);

        const client = await pool.connect();

        try {
            await client.query("BEGIN");

            await client.query(
                `
                SELECT id
                FROM posts
                WHERE id = $1
                FOR UPDATE
                `,
                [post.id]
            );

            const claimed =
                await downloads.claimNextDownloadJob(
                    "worker-locked-test"
                );

            assert.equal(claimed, null);

        } finally {
            try {
                await client.query("ROLLBACK");
            } finally {
                client.release();
            }
        }
    }
);


test(
    "Two workers can claim different jobs",
    async () => {
        const first =
            await createCommittedFixture();

        const second =
            await createCommittedFixture();

        const firstJob =
            await createQueuedJob(first);

        const secondJob =
            await createQueuedJob(second);

        const results = await Promise.all([
            downloads.claimNextDownloadJob(
                "worker-a"
            ),

            downloads.claimNextDownloadJob(
                "worker-b"
            )
        ]);

        const claimed = results.filter(Boolean);

        assert.equal(claimed.length, 2);

        assert.deepEqual(
            new Set(claimed.map(job => job.id)),
            new Set([
                firstJob.job.id,
                secondJob.job.id
            ])
        );
    }
);


test(
    "Valid worker can renew its lease",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const job =
            await downloads.claimNextDownloadJob(
                "worker-heartbeat"
            );

        const renewed =
            await downloads.renewJobLease(
                job.id,
                job.claim_token,
                180
            );

        assert.ok(renewed);

        assert.equal(
            renewed.claim_token,
            job.claim_token
        );

        assert.ok(
            new Date(renewed.lease_expires_at) >
            new Date(job.lease_expires_at)
        );
    }
);


test(
    "Incorrect claim token cannot renew a lease",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const job =
            await downloads.claimNextDownloadJob(
                "worker-token"
            );

        const renewed =
            await downloads.renewJobLease(
                job.id,
                randomUUID(),
                120
            );

        assert.equal(renewed, null);
    }
);


test(
    "Expired worker cannot renew its lease",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const job =
            await downloads.claimNextDownloadJob(
                "worker-expired"
            );

        await expireLease(job.id);

        const renewed =
            await downloads.renewJobLease(
                job.id,
                job.claim_token,
                120
            );

        assert.equal(renewed, null);
    }
);


test(
    "Expired claim is rejected inside an older transaction",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const job =
            await downloads.claimNextDownloadJob(
                "worker-old-transaction"
            );

        await withTransaction(async db => {
            await db.query("SELECT NOW()");

            await expireLease(job.id);

            await assert.rejects(
                downloads.requireActiveClaim(
                    job.id,
                    job.claim_token,
                    db
                ),
                {
                    code: "DOWNLOAD_CLAIM_LOST"
                }
            );
        });
    }
);


test(
    "Concurrent recovery processes recover an expired job once",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const job =
            await downloads.claimNextDownloadJob(
                "worker-crashed"
            );

        await expireLease(job.id);

        const results = await Promise.all([
            downloads.recoverExpiredJobs(),
            downloads.recoverExpiredJobs()
        ]);

        const recovered = results.flat();

        assert.equal(recovered.length, 1);

        assert.equal(recovered[0].id, job.id);

        assert.equal(
            recovered[0].status,
            "interrupted"
        );

        assert.equal(
            recovered[0].retry_mode,
            "automatic"
        );

        assert.equal(
            recovered[0].claim_token,
            null
        );
    }
);


test(
    "Recovered job receives a new claim token",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const original =
            await downloads.claimNextDownloadJob(
                "worker-original"
            );

        await expireLease(original.id);

        await downloads.recoverExpiredJobs();

        const replacement =
            await downloads.claimNextDownloadJob(
                "worker-replacement"
            );

        assert.equal(
            replacement.id,
            original.id
        );

        assert.notEqual(
            replacement.claim_token,
            original.claim_token
        );

        const renewed =
            await downloads.renewJobLease(
                original.id,
                original.claim_token,
                120
            );

        assert.equal(renewed, null);
    }
);


test(
    "Recovery does not interrupt a healthy worker",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const job =
            await downloads.claimNextDownloadJob(
                "worker-healthy"
            );

        const recovered =
            await downloads.recoverExpiredJobs();

        assert.equal(recovered.length, 0);

        const current =
            await downloads.getDownloadJobById(
                job.id
            );

        assert.equal(
            current.status,
            "downloading"
        );
    }
);


test(
    "Active download prevents ignoring its post",
    async () => {
        const fixture =
            await createCommittedFixture();

        const { post } =
            await createQueuedJob(fixture);

        await downloads.claimNextDownloadJob(
            "worker-ignore-test"
        );

        await assert.rejects(
            history.ignorePost({
                postId: post.id,
                reason: "not-interested"
            })
        );

        const current =
            await posts.getPostById(post.id);

        assert.equal(current.status, "pending");
    }
);


test(
    "Ignored post cannot be claimed",
    async () => {
        const fixture =
            await createCommittedFixture();

        const { post } =
            await createQueuedJob(fixture);

        await history.ignorePost({
            postId: post.id,
            reason: "not-interested"
        });

        const claimed =
            await downloads.claimNextDownloadJob(
                "worker-ignored-test"
            );

        assert.equal(claimed, null);
    }
);


test(
    "Active download prevents disabling or restoring links",
    async () => {
        const fixture =
            await createCommittedFixture();

        const { post } =
            await createQueuedJob(fixture);

        const result = await links.upsertPostLink({
            postId: post.id,
            url: "https://example.com/file-a"
        });

        await downloads.claimNextDownloadJob(
            "worker-link-test"
        );

        await assert.rejects(
            links.disableLink(result.link.id),
            {
                code: "POST_DOWNLOAD_ACTIVE"
            }
        );

        await assert.rejects(
            links.restoreLink(result.link.id),
            {
                code: "POST_DOWNLOAD_ACTIVE"
            }
        );
    }
);


test(
    "Active download cannot be manually requeued",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const job =
            await downloads.claimNextDownloadJob(
                "worker-retry-test"
            );

        const result =
            await downloads.requestJobRetry(
                job.id
            );

        assert.equal(result, null);
    }
);


test(
    "Heartbeat detects invalid ownership",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const job =
            await downloads.claimNextDownloadJob(
                "worker-heartbeat-invalid"
            );

        const heartbeat = startJobHeartbeat({
            jobId: job.id,
            claimToken: randomUUID(),
            intervalMs: 1000,
            leaseSeconds: 120
        });

        try {
            const deadline = Date.now() + 5000;

            while (
                !heartbeat.signal.aborted &&
                Date.now() < deadline
            ) {
                await sleep(25);
            }

            assert.equal(
                heartbeat.signal.aborted,
                true
            );

            assert.equal(
                heartbeat.getError().code,
                "DOWNLOAD_CLAIM_LOST"
            );

        } finally {
            await heartbeat.stop();
        }
    }
);


test(
    "Normal heartbeat shutdown does not report ownership loss",
    async () => {
        const fixture =
            await createCommittedFixture();

        await createQueuedJob(fixture);

        const job =
            await downloads.claimNextDownloadJob(
                "worker-heartbeat-stop"
            );

        const heartbeat = startJobHeartbeat({
            jobId: job.id,
            claimToken: job.claim_token,
            intervalMs: 1000,
            leaseSeconds: 120
        });

        try {
            await sleep(100);

        } finally {
            await heartbeat.stop();
        }

        assert.equal(
            heartbeat.signal.aborted,
            false
        );

        assert.equal(
            heartbeat.getError(),
            null
        );
    }
);


test(
    "Transaction error classification is conservative",
    () => {
        assert.equal(
            isRetryableTransactionError({
                code: "40001"
            }),
            true
        );

        assert.equal(
            isRetryableTransactionError({
                code: "40P01"
            }),
            true
        );

        for (const code of [
            "23505",
            "23503",
            "23514",
            "55P03",
            "57014",
            "08006"
        ]) {
            assert.equal(
                isRetryableTransactionError({ code }),
                false
            );
        }
    }
);


test(
    "Retryable transaction restarts after serialization failure",
    async () => {
        let attempts = 0;

        const result =
            await withRetryableTransaction(
                async db => {
                    attempts++;

                    if (attempts === 1) {
                        await db.query(`
                            DO $$
                            BEGIN
                                RAISE EXCEPTION
                                    'Synthetic serialization failure'
                                    USING ERRCODE = '40001';
                            END
                            $$;
                        `);
                    }

                    const response =
                        await db.query(
                            "SELECT 42 AS value"
                        );

                    return response.rows[0].value;
                },
                {
                    retries: 2
                }
            );

        assert.equal(attempts, 2);

        assert.equal(result, 42);
    }
);


test(
    "Non-retryable transaction errors are not repeated",
    async () => {
        let attempts = 0;

        await assert.rejects(
            withRetryableTransaction(
                async db => {
                    attempts++;

                    await db.query(`
                        DO $$
                        BEGIN
                            RAISE EXCEPTION
                                'Synthetic unique violation'
                                USING ERRCODE = '23505';
                        END
                        $$;
                    `);
                },
                {
                    retries: 3
                }
            ),
            {
                code: "23505"
            }
        );

        assert.equal(attempts, 1);
    }
);