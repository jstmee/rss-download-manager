const {
    test,
    before,
    after
} = require("node:test");

const assert = require("node:assert/strict");

const {
    pool,
    verifyTestDatabase,
    createFixture,
    isolatedTest
} = require("./helpers");

const {
    withTransaction
} = require("../../src/database/transaction");

const websites = require(
    "../../src/database/repositories/websites"
);

const feeds = require(
    "../../src/database/repositories/feeds"
);

const hosts = require(
    "../../src/database/repositories/hosts"
);

const posts = require(
    "../../src/database/repositories/posts"
);

const links = require(
    "../../src/database/repositories/links"
);

const downloads = require(
    "../../src/database/repositories/downloads"
);

const storage = require(
    "../../src/database/repositories/storage"
);

const collections = require(
    "../../src/database/repositories/collections"
);

const history = require(
    "../../src/database/repositories/history"
);

const completion = require(
    "../../src/database/repositories/completion"
);


before(async () => {
    await verifyTestDatabase();
});


after(async () => {
    await pool.end();
});


test("Transaction rollback preserves database consistency", async () => {
    const code = `rollback-${Date.now()}`;

    await assert.rejects(
        withTransaction(async db => {
            await websites.upsertWebsite(
                {
                    code,
                    name: "Rollback Test"
                },
                db
            );

            throw new Error("Intentional failure");
        }),
        /Intentional failure/
    );

    const website =
        await websites.getWebsiteByCode(code);

    assert.equal(website, null);
});


test("Website registration prevents duplicates", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        const updated = await websites.upsertWebsite(
            {
                code: fixture.website.code,
                name: "Updated Website"
            },
            db
        );

        assert.equal(
            updated.id,
            fixture.website.id
        );

        assert.equal(
            updated.name,
            "Updated Website"
        );
    });
});


test("Feed success updates scheduling information", async () => {
    await isolatedTest(async db => {
        const { feed } = await createFixture(db);

        const updated =
            await feeds.markFeedSuccess(
                feed.id,
                db
            );

        assert.ok(updated.last_checked_at);
        assert.ok(updated.last_success_at);
        assert.equal(updated.consecutive_failures, 0);

        assert.ok(
            updated.next_check_at >
            updated.last_checked_at
        );
    });
});


test("Feed failure increments failure counter", async () => {
    await isolatedTest(async db => {
        const { feed } = await createFixture(db);

        const updated =
            await feeds.markFeedFailure(
                feed.id,
                "Synthetic network error",
                db
            );

        assert.equal(
            updated.consecutive_failures,
            1
        );

        assert.equal(
            updated.last_error,
            "Synthetic network error"
        );
    });
});


test("Disabled feeds are excluded from due feeds", async () => {
    await isolatedTest(async db => {
        const { feed } = await createFixture(db);

        await feeds.setFeedEnabled(
            feed.id,
            false,
            db
        );

        const due = await feeds.getDueFeeds(db);

        assert.equal(
            due.some(item => item.id === feed.id),
            false
        );
    });
});


test("Host domains are matched case-insensitively", async () => {
    await isolatedTest(async db => {
        const { host, domain } =
            await createFixture(db);

        const found = await hosts.getHostByDomain(
            domain.toUpperCase(),
            db
        );

        assert.equal(found.id, host.id);
    });
});


test("Automatic host settings are respected", async () => {
    await isolatedTest(async db => {
        const { host } = await createFixture(db);

        await hosts.setAutomaticDownloadEnabled(
            host.id,
            false,
            db
        );

        const available =
            await hosts.listAutomaticHosts(db);

        assert.equal(
            available.some(
                item => item.id === host.id
            ),
            false
        );
    });
});


test("Repeated RSS discovery does not duplicate posts", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        const saved = await posts.upsertPost(
            fixture.postData,
            db
        );

        assert.equal(saved.isNew, false);

        assert.equal(
            saved.post.id,
            fixture.post.id
        );

        const entries =
            await history.listPostStatusHistory(
                fixture.post.id,
                {},
                db
            );

        assert.equal(entries.length, 1);
        assert.equal(entries[0].new_status, "pending");
    });
});


test("Post retains canonical feed across multiple feeds", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        const secondFeed = await feeds.upsertFeed(
            {
                websiteId: fixture.website.id,
                code: "second",
                url: `https://${fixture.suffix}.example/second`
            },
            db
        );

        const saved = await posts.upsertPost(
            {
                ...fixture.postData,
                feedId: secondFeed.id
            },
            db
        );

        assert.equal(saved.isNew, false);

        assert.equal(
            saved.post.canonical_feed_id,
            fixture.feed.id
        );

        const associations =
            await posts.listPostFeeds(
                fixture.post.id,
                db
            );

        assert.equal(associations.length, 2);

        assert.equal(
            associations[0].is_canonical,
            true
        );
    });
});


test("Custom titles preserve original RSS titles", async () => {
    await isolatedTest(async db => {
        const { post } = await createFixture(db);

        const updated = await posts.setCustomTitle(
            post.id,
            "My Custom Title",
            db
        );

        assert.equal(
            updated.custom_title,
            "My Custom Title"
        );

        assert.equal(
            updated.original_title,
            post.original_title
        );

        const restored = await posts.setCustomTitle(
            post.id,
            null,
            db
        );

        assert.equal(restored.custom_title, null);
    });
});


test("Supported and unknown links are preserved", async () => {
    await isolatedTest(async db => {
        const { post, domain, host } =
            await createFixture(db);

        const result = await links.upsertPostLinks(
            post.id,
            [
                `https://${domain}/file-a`,
                "https://unknown.example/file-b"
            ],
            db
        );

        assert.equal(result.newLinks.length, 2);

        assert.equal(
            result.newSupportedLinks.length,
            1
        );

        assert.equal(
            result.newSupportedLinks[0].host_id,
            host.id
        );

        const unknown = result.newLinks.find(
            link => link.hostname === "unknown.example"
        );

        assert.equal(unknown.host_id, null);
    });
});


test("Duplicate URLs are not inserted again", async () => {
    await isolatedTest(async db => {
        const { post, domain } =
            await createFixture(db);

        const url = `https://${domain}/file-a`;

        await links.upsertPostLinks(
            post.id,
            [url, url],
            db
        );

        const repeated =
            await links.upsertPostLinks(
                post.id,
                [url],
                db
            );

        assert.equal(repeated.newLinks.length, 0);

        assert.equal(
            repeated.existingLinks.length,
            1
        );

        const saved = await links.listPostLinks(
            post.id,
            db
        );

        assert.equal(saved.length, 1);
    });
});


test("Newly discovered links are identified", async () => {
    await isolatedTest(async db => {
        const { post, domain } =
            await createFixture(db);

        const first = `https://${domain}/file-a`;
        const second = `https://${domain}/file-b`;

        await links.upsertPostLinks(
            post.id,
            [first],
            db
        );

        const result = await links.upsertPostLinks(
            post.id,
            [first, second],
            db
        );

        assert.equal(result.newLinks.length, 1);

        assert.equal(
            result.newLinks[0].url,
            second
        );
    });
});


test("Dead links remain dead after RSS rediscovery", async () => {
    await isolatedTest(async db => {
        const { post, domain } =
            await createFixture(db);

        const url = `https://${domain}/dead`;

        const saved = await links.upsertPostLink(
            {
                postId: post.id,
                url
            },
            db
        );

        await links.recordLinkFailure(
            saved.link.id,
            {
                errorCode: "FILE_NOT_FOUND",
                permanent: true
            },
            db
        );

        const repeated =
            await links.upsertPostLink(
                {
                    postId: post.id,
                    url
                },
                db
            );

        assert.equal(repeated.link.status, "dead");

        const automatic =
            await links.listAutomaticLinks(
                post.id,
                db
            );

        assert.equal(automatic.length, 0);
    });
});


test("Previously unknown domains can be recognized", async () => {
    await isolatedTest(async db => {
        const { post, host, suffix } =
            await createFixture(db);

        const domain = `new-${suffix}.example`;

        const saved = await links.upsertPostLink(
            {
                postId: post.id,
                url: `https://${domain}/file`
            },
            db
        );

        assert.equal(saved.link.host_id, null);

        await hosts.addHostDomain(
            host.id,
            domain,
            db
        );

        await links.refreshHostMappings(db);

        const updated = await links.getLinkById(
            saved.link.id,
            db
        );

        assert.equal(updated.host_id, host.id);
    });
});


test("Only one active download job exists per post", async () => {
    await isolatedTest(async db => {
        const { post, host } =
            await createFixture(db);

        const first =
            await downloads.createDownloadJob(
                {
                    postId: post.id,
                    hostId: host.id
                },
                db
            );

        const second =
            await downloads.createDownloadJob(
                {
                    postId: post.id,
                    hostId: host.id
                },
                db
            );

        assert.equal(first.isNew, true);
        assert.equal(second.isNew, false);

        assert.equal(
            first.job.id,
            second.job.id
        );
    });
});


test("Posts without preferred hosts receive correct status", async () => {
    await isolatedTest(async db => {
        const { post, host } =
            await createFixture(db);

        const saved =
            await downloads.createDownloadJob(
                {
                    postId: post.id
                },
                db
            );

        assert.equal(
            saved.job.status,
            "no_preferred_host"
        );

        const updated =
            await downloads.assignJobHost(
                saved.job.id,
                host.id,
                db
            );

        assert.equal(updated.status, "queued");
        assert.equal(updated.host_id, host.id);
    });
});


async function createClaimedJob(db) {
    const fixture = await createFixture(db);

    const saved =
        await downloads.createDownloadJob(
            {
                postId: fixture.post.id,
                hostId: fixture.host.id,
                priority: 0
            },
            db
        );

    const claimed =
        await downloads.claimNextDownloadJob(
            "test-worker",
            {},
            db
        );

    assert.ok(claimed);

    assert.equal(
        claimed.id,
        saved.job.id,
        "Unexpected job claimed. Test database must not contain active fixture jobs."
    );

    return {
        ...fixture,
        job: claimed
    };
}


test("Worker can claim and renew a download job", async () => {
    await isolatedTest(async db => {
        const { job } = await createClaimedJob(db);

        assert.equal(job.status, "downloading");
        assert.ok(job.claim_token);
        assert.ok(job.lease_expires_at);

        const renewed = await downloads.renewJobLease(
            job.id,
            job.claim_token,
            180,
            db
        );

        assert.ok(renewed);

        assert.ok(
            renewed.lease_expires_at >
            job.lease_expires_at
        );
    });
});


test("A second worker cannot claim the same job", async () => {
    await isolatedTest(async db => {
        const { job } = await createClaimedJob(db);

        const second =
            await downloads.claimNextDownloadJob(
                "second-worker",
                {},
                db
            );

        assert.notEqual(
            second?.id,
            job.id
        );
    });
});


test("Invalid claim token cannot renew a job", async () => {
    await isolatedTest(async db => {
        const { job } = await createClaimedJob(db);

        const renewed = await downloads.renewJobLease(
            job.id,
            "00000000-0000-4000-8000-000000000000",
            120,
            db
        );

        assert.equal(renewed, null);
    });
});


async function createDownloadFileFixture(db) {
    const fixture = await createClaimedJob(db);

    const saved = await links.upsertPostLink(
        {
            postId: fixture.post.id,
            url: `https://${fixture.domain}/file`
        },
        db
    );

    const file = await downloads.ensureDownloadFile(
        {
            jobId: fixture.job.id,
            claimToken: fixture.job.claim_token,
            postLinkId: saved.link.id
        },
        db
    );

    return {
        ...fixture,
        link: saved.link,
        file
    };
}


test("File progress is recorded correctly", async () => {
    await isolatedTest(async db => {
        const { job, file } =
            await createDownloadFileFixture(db);

        const updated =
            await downloads.updateFileProgress(
                {
                    jobId: job.id,
                    claimToken: job.claim_token,
                    fileId: file.id,
                    downloadedBytes: 500,
                    expectedBytes: 1000,
                    fileName: "example.zip",
                    etag: '"synthetic-etag"'
                },
                db
            );

        assert.equal(updated.status, "downloading");

        assert.equal(
            updated.downloaded_bytes,
            "500"
        );

        assert.equal(
            updated.expected_bytes,
            "1000"
        );

        const progress =
            await downloads.getDownloadJobProgress(
                job.id,
                db
            );

        assert.equal(progress.total_files, "1");
        assert.equal(progress.partial_bytes, "500");
    });
});


test("Temporary failures schedule automatic retries", async () => {
    await isolatedTest(async db => {
        const { job } = await createClaimedJob(db);

        const failed =
            await downloads.failDownloadJob(
                {
                    jobId: job.id,
                    claimToken: job.claim_token,
                    errorCode: "NETWORK_ERROR",
                    retryable: true
                },
                db
            );

        assert.equal(failed.status, "failed");
        assert.equal(failed.retry_mode, "automatic");
        assert.equal(failed.claim_token, null);
        assert.equal(failed.automatic_retry_count, 1);

        assert.ok(
            failed.next_retry_at >
            failed.updated_at
        );
    });
});


test("Permanent failures require manual retry", async () => {
    await isolatedTest(async db => {
        const { job } = await createClaimedJob(db);

        const failed =
            await downloads.failDownloadJob(
                {
                    jobId: job.id,
                    claimToken: job.claim_token,
                    errorCode: "DISK_FULL",
                    retryable: false
                },
                db
            );

        assert.equal(failed.retry_mode, "manual");
        assert.equal(failed.next_retry_at, null);

        const retried =
            await downloads.requestJobRetry(
                job.id,
                db
            );

        assert.equal(retried.status, "queued");
    });
});


test("Download attempt history records results", async () => {
    await isolatedTest(async db => {
        const { job, file } =
            await createDownloadFileFixture(db);

        const attempt =
            await downloads.startDownloadAttempt(
                {
                    jobId: job.id,
                    claimToken: job.claim_token,
                    fileId: file.id
                },
                db
            );

        const finished =
            await downloads.finishDownloadAttempt(
                {
                    jobId: job.id,
                    claimToken: job.claim_token,
                    attemptId: attempt.id,
                    status: "succeeded",
                    bytesAfter: 1000
                },
                db
            );

        assert.equal(finished.status, "succeeded");
        assert.equal(finished.bytes_after, "1000");
        assert.ok(finished.finished_at);
    });
});


test("Expired worker claims become interrupted", async () => {
    await isolatedTest(async db => {
        const { job } = await createClaimedJob(db);

        await db.query(
            `
            UPDATE download_jobs

            SET
                claimed_at = NOW() - INTERVAL '3 minutes',
                heartbeat_at = NOW() - INTERVAL '2 minutes',
                lease_expires_at = NOW() - INTERVAL '1 minute'

            WHERE id = $1
            `,
            [job.id]
        );

        const recovered =
            await downloads.recoverExpiredJobs(db);

        const found = recovered.find(
            item => item.id === job.id
        );

        assert.ok(found);
        assert.equal(found.status, "interrupted");
        assert.equal(found.retry_mode, "automatic");
        assert.equal(found.claim_token, null);
    });
});


async function createStorageFixture(
    fixture,
    db,
    label = "downloads"
) {
    return storage.registerStorageLocation(
        {
            code: `${label}-${fixture.suffix}`,
            name: `Test ${label}`,
            machineId: `machine-${fixture.suffix}`,
            rootPath: `C:/test/${fixture.suffix}/${label}`,

            purpose: label === "staging"
                ? "staging"
                : "downloads"
        },
        db
    );
}


test("Storage registration preserves identity", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        const location =
            await createStorageFixture(fixture, db);

        const repeated =
            await createStorageFixture(fixture, db);

        assert.equal(location.id, repeated.id);
    });
});


test("Unsafe relative paths are rejected", () => {
    assert.throws(
        () => storage.normalizeRelativePath("../file.zip")
    );

    assert.throws(
        () => storage.normalizeRelativePath("C:\\file.zip")
    );

    assert.throws(
        () => storage.normalizeRelativePath("/file.zip")
    );

    assert.equal(
        storage.normalizeRelativePath("folder\\file.zip"),
        "folder/file.zip"
    );
});


test("Offline storage retains registered records", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        const location =
            await createStorageFixture(fixture, db);

        const updated =
            await storage.updateStorageAvailability(
                location.id,
                {
                    status: "offline"
                },
                db
            );

        assert.equal(
            updated.availability_status,
            "offline"
        );

        assert.equal(updated.id, location.id);
    });
});


test("Post folder assignment is preserved", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        const location =
            await createStorageFixture(fixture, db);

        await storage.assignPostFolder(
            {
                postId: fixture.post.id,
                storageLocationId: location.id,
                relativePath: "test-post"
            },
            db
        );

        const folder = await storage.getPostFolder(
            fixture.post.id,
            db
        );

        assert.equal(
            folder.folder_relative_path,
            "test-post"
        );
    });
});


test("Manual files can be registered without download jobs", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        const location =
            await createStorageFixture(fixture, db);

        const saved = await completion.registerManualFile(
            {
                postId: fixture.post.id,
                fileName: "example.zip",
                size: 1000,
                storageLocationId: location.id,
                relativePath: "test-post/example.zip"
            },
            db
        );

        assert.equal(saved.isNew, true);
        assert.equal(saved.file.job_id, null);
        assert.equal(saved.file.post_link_id, null);

        assert.equal(
            saved.file.acquisition_method,
            "manual"
        );

        assert.equal(saved.file.status, "completed");
    });
});


test("A file can have multiple physical locations", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        const first =
            await createStorageFixture(fixture, db);

        const second =
            await createStorageFixture(
                fixture,
                db,
                "backup"
            );

        const saved =
            await completion.registerManualFile(
                {
                    postId: fixture.post.id,
                    fileName: "example.zip",
                    size: 1000,
                    storageLocationId: first.id,
                    relativePath: "example.zip"
                },
                db
            );

        const backup = await storage.addFileLocation(
            {
                fileId: saved.file.id,
                storageLocationId: second.id,
                relativePath: "example.zip",
                isPrimary: true
            },
            db
        );

        const locations =
            await storage.listFileLocations(
                saved.file.id,
                db
            );

        assert.equal(locations.length, 2);

        const primary = locations.filter(
            location => location.is_primary
        );

        assert.equal(primary.length, 1);
        assert.equal(primary[0].id, backup.id);
    });
});


test("One post can belong to multiple collections", async () => {
    await isolatedTest(async db => {
        const { post, suffix } =
            await createFixture(db);

        const first = await collections.createCollection(
            {
                name: `Collection A ${suffix}`
            },
            db
        );

        const second = await collections.createCollection(
            {
                name: `Collection B ${suffix}`
            },
            db
        );

        for (const collection of [first, second]) {
            await collections.assignPostToCollection(
                {
                    collectionId: collection.id,
                    postId: post.id
                },
                db
            );
        }

        const memberships =
            await collections.listPostCollections(
                post.id,
                db
            );

        assert.equal(memberships.length, 2);
    });
});


test("Bulk collection assignment prevents duplicates", async () => {
    await isolatedTest(async db => {
        const { post, suffix } =
            await createFixture(db);

        const collection =
            await collections.createCollection(
                {
                    name: `Bulk ${suffix}`
                },
                db
            );

        const result =
            await collections.assignPostsToCollection(
                collection.id,
                [post.id, post.id],
                db
            );

        assert.equal(result.requestedCount, 1);
        assert.equal(result.assignedCount, 1);

        const repeated =
            await collections.assignPostsToCollection(
                collection.id,
                [post.id],
                db
            );

        assert.equal(repeated.assignedCount, 0);
        assert.equal(repeated.existingCount, 1);
    });
});


test("Collection aliases are searchable", async () => {
    await isolatedTest(async db => {
        const { suffix } = await createFixture(db);

        const collection =
            await collections.createCollection(
                {
                    name: `Original ${suffix}`
                },
                db
            );

        await collections.addCollectionAlias(
            collection.id,
            `Alternative ${suffix}`,
            db
        );

        const results =
            await collections.searchCollections(
                `alternative ${suffix}`,
                {},
                db
            );

        assert.ok(
            results.some(
                item => item.id === collection.id
            )
        );
    });
});


test("Collection merging consolidates memberships", async () => {
    await isolatedTest(async db => {
        const { post, suffix } =
            await createFixture(db);

        const source =
            await collections.createCollection(
                {
                    name: `Source ${suffix}`
                },
                db
            );

        const target =
            await collections.createCollection(
                {
                    name: `Target ${suffix}`
                },
                db
            );

        for (const collection of [source, target]) {
            await collections.assignPostToCollection(
                {
                    collectionId: collection.id,
                    postId: post.id
                },
                db
            );
        }

        await collections.mergeCollections(
            source.id,
            target.id,
            db
        );

        const old =
            await collections.getCollectionById(
                source.id,
                db
            );

        assert.equal(
            old.merged_into_id,
            target.id
        );

        const members =
            await collections.listCollectionPosts(
                target.id,
                {},
                db
            );

        assert.equal(members.length, 1);
        assert.equal(members[0].id, post.id);
    });
});


test("Ignoring and restoring posts records history", async () => {
    await isolatedTest(async db => {
        const { post } = await createFixture(db);

        const ignored = await history.ignorePost(
            {
                postId: post.id,
                reason: "not-interested"
            },
            db
        );

        assert.equal(ignored.status, "ignored");

        const restored =
            await history.restoreIgnoredPost(
                post.id,
                db
            );

        assert.equal(restored.status, "pending");
        assert.equal(restored.ignore_reason, null);

        const entries =
            await history.listPostStatusHistory(
                post.id,
                {},
                db
            );

        assert.equal(entries.length, 3);

        assert.deepEqual(
            entries.map(entry => entry.new_status),
            ["pending", "ignored", "pending"]
        );
    });
});


test("Ignored posts remain ignored during RSS discovery", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        await history.ignorePost(
            {
                postId: fixture.post.id,
                reason: "not-interested"
            },
            db
        );

        const saved = await posts.upsertPost(
            fixture.postData,
            db
        );

        assert.equal(saved.post.status, "ignored");
        assert.equal(saved.isNew, false);
    });
});


test("Manual completion prevents automatic downloading", async () => {
    await isolatedTest(async db => {
        const fixture = await createFixture(db);

        const location =
            await createStorageFixture(fixture, db);

        const job =
            await downloads.createDownloadJob(
                {
                    postId: fixture.post.id,
                    hostId: fixture.host.id
                },
                db
            );

        await completion.registerManualFile(
            {
                postId: fixture.post.id,
                fileName: "example.zip",
                size: 1000,
                storageLocationId: location.id,
                relativePath: "example.zip"
            },
            db
        );

        const completed =
            await completion.completeManualPost(
                fixture.post.id,
                db
            );

        assert.equal(completed.status, "completed");

        assert.equal(
            completed.completion_method,
            "manual"
        );

        const cancelled =
            await downloads.getDownloadJobById(
                job.job.id,
                db
            );

        assert.equal(cancelled.status, "cancelled");

        const repeated = await posts.upsertPost(
            fixture.postData,
            db
        );

        assert.equal(
            repeated.post.status,
            "completed"
        );
    });
});


test("Automatic completion rejects unfinished files", async () => {
    await isolatedTest(async db => {
        const { job } =
            await createDownloadFileFixture(db);

        await assert.rejects(
            completion.completeAutomaticJob(
                {
                    jobId: job.id,
                    claimToken: job.claim_token
                },
                db
            ),
            /Required files are still incomplete/
        );
    });
});


test("Automatic file promotion and job completion", async () => {
    await isolatedTest(async db => {
        const fixture =
            await createDownloadFileFixture(db);

        const { job, file, post } = fixture;

        const destination =
            await createStorageFixture(fixture, db);

        const staging =
            await createStorageFixture(
                fixture,
                db,
                "staging"
            );

        const sha256 = "a".repeat(64);

        await downloads.updateFileProgress(
            {
                jobId: job.id,
                claimToken: job.claim_token,
                fileId: file.id,
                downloadedBytes: 1000,
                expectedBytes: 1000,
                fileName: "example.zip"
            },
            db
        );

        await storage.setPartialFileLocation(
            {
                jobId: job.id,
                claimToken: job.claim_token,
                fileId: file.id,
                storageLocationId: staging.id,
                relativePath: "example.zip.part"
            },
            db
        );

        const operation =
            await storage.createStorageOperation(
                {
                    postId: post.id,
                    fileId: file.id,
                    operationType: "promote_file",
                    sourceStorageLocationId: staging.id,
                    sourceRelativePath: "example.zip.part",
                    destinationStorageLocationId: destination.id,
                    destinationRelativePath: "example.zip",
                    expectedBytes: 1000,
                    expectedSha256: sha256
                },
                db
            );

        await storage.transitionStorageOperation(
            {
                operationId: operation.id,
                operationToken: operation.operation_token,
                expectedStatus: "prepared",
                nextStatus: "in_progress"
            },
            db
        );

        await storage.transitionStorageOperation(
            {
                operationId: operation.id,
                operationToken: operation.operation_token,
                expectedStatus: "in_progress",
                nextStatus: "filesystem_completed"
            },
            db
        );

        const completedFile =
            await completion.completeAutomaticFile(
                {
                    jobId: job.id,
                    claimToken: job.claim_token,
                    fileId: file.id,
                    operationId: operation.id,
                    operationToken: operation.operation_token,
                    fileName: "example.zip",
                    size: 1000,
                    sha256
                },
                db
            );

        assert.equal(
            completedFile.status,
            "completed"
        );

        assert.equal(
            completedFile.partial_relative_path,
            null
        );

        const committed =
            await storage.getStorageOperation(
                operation.id,
                db
            );

        assert.equal(committed.status, "committed");

        // Availability can change after a successful, verified promotion.
        await db.query("UPDATE file_locations SET status='missing' WHERE download_file_id=$1", [file.id]);

        const completedPost =
            await completion.completeAutomaticJob(
                {
                    jobId: job.id,
                    claimToken: job.claim_token
                },
                db
            );

        assert.equal(
            completedPost.status,
            "completed"
        );

        assert.equal(
            completedPost.completion_method,
            "automatic"
        );

        const finalJob =
            await downloads.getDownloadJobById(
                job.id,
                db
            );

        assert.equal(finalJob.status, "completed");
        assert.equal(finalJob.claim_token, null);
    });
});