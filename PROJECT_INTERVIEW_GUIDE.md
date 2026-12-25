# RSS Download Manager v2.0.0 — Project Interview & Learning Guide

**Source baseline:** uploaded Git archive, commit `3a22aa19f47366e9244281c6ffd063ec0b4f7ae7`, package version 2.0.0. This is a static source review, not a fresh installation, security audit or executed test report. Answers distinguish implemented behavior from proposed improvements. Use only authorized feeds and files.

## How to use this guide

Learn the architecture first, then trace each answer in the cited source paths. Cover the answer and explain it aloud; reproduce the important SQL and state transitions from memory. Never claim you personally designed or tested something you did not. Questions are grouped by topic; the short answer is followed by the reasoning you should be able to defend. No guide can predict every interview question.

## 1. Project introduction and resume discussion (highest priority)

### Q1. Explain your project in 30 seconds.
I built an RSS monitoring and download management application using Node.js and PostgreSQL, with AI-assisted development. It discovers posts from configured feeds, deduplicates them, schedules eligible download jobs, and tracks progress and failures. Independent monitor and worker processes allow ingestion to continue during downloads. It supports resumable transfers, transactional job ownership, staged file promotion and a management CLI.

### Q2. Explain it in two minutes.
The original application stored state in JSON. The PostgreSQL version separates discovery, scheduling, downloading and management. The monitor polls due feeds, parses XML, extracts links from HTML descriptions and writes posts, feed associations and jobs in transactions. The worker claims eligible jobs using PostgreSQL row locks and a lease, resolves authorized provider links through Playwright, and streams bytes to local staging. It checks file identity before resuming and promotes validated files into final storage using a recorded storage operation. The CLI exposes pending, completed and failed work, manual downloads, retries and profiles. The system is intended for local use; only Cloudfam is automated, and deployment and security hardening remain future work.

### Q3. What problem does it solve?
Repeatedly checking feeds, identifying previously downloaded posts and recovering interrupted transfers are tedious. Persistent state automates discovery and keeps a history, while manual workflows handle unsupported providers.

### Q4. Who are the users?
A local operator managing authorized downloads. It is not a public multi-tenant download service. Profiles separate datasets, not authenticated SaaS tenants.

### Q5. What is the most interesting engineering challenge?
Keeping database state and actual filesystem state consistent despite interruption. PostgreSQL cannot roll back an external file operation. The design uses staging, identity checks, ownership tokens, recorded operations and recoverable promotion rather than claiming a single atomic transaction across both systems.

### Q6. Why did you choose this project?
Describe your real motivation. A defensible technical motivation is learning persistent background jobs, failure handling and automation through a useful application. Do not invent business customers or production scale.

### Q7. What did you personally contribute if AI helped?
Explain honestly that AI helped generate and iterate on code; identify the requirements, design choices, tests and debugging you actually performed. Demonstrate understanding by tracing a job and explaining the locking and recovery mechanisms. Do not claim sole authorship of every line.

### Q8. What are your measurable results?
Use only measured results you can reproduce. This archive establishes features, not throughput, uptime, user counts or performance gains. Benchmark a synthetic workload before claiming numerical improvements.

### Q9. Is this a production-ready system?
It is a versioned local application. Package version is 2.0.0, but README still describes beta.3 and documents outstanding live tests and dependency risks. Do not equate a stable tag with production certification.

### Q10. What resume bullet is defensible?
“Built an AI-assisted Node.js/PostgreSQL RSS download manager with transactional job claiming, resumable HTTP transfers, persistent retry state, and staged file recovery.” Be ready to explain each phrase.

## 2. Architecture and execution flow

```mermaid
flowchart TD
    A[Configured RSS feeds] --> B[RSS monitor]
    B --> C[(PostgreSQL)]
    D[Management CLI] --> C
    C --> E[Download worker]
    E --> F[Playwright URL resolution]
    F --> G[Native HTTP streaming]
    G --> H[Staging storage]
    H --> I[Validated hardlink promotion]
    I --> J[Final storage]
    E --> C
    I --> C
```

### Q11. What are the main components?
`src/rss-monitor/` discovers posts; `src/database/services/` coordinates ingestion and planning; `src/database/repositories/` owns SQL operations; `src/worker/` owns the download lifecycle; `src/downloader/` handles provider resolution and transfers; `src/management/` handles CLI commands. `migrations/` defines the schema.

### Q12. Is it a microservice architecture?
No. It is a modular application with independent local processes and a shared PostgreSQL database. There are no separately deployed network services with independent data ownership.

### Q13. How do monitor and worker communicate?
Through persisted database rows. The monitor creates or updates jobs; the worker polls eligible rows. There is no Redis, Kafka or direct RPC between them.

### Q14. Why separate processes?
A long download or browser delay should not block RSS discovery. Independent lifecycle and fault isolation are useful, although both depend on the database and local machine.

### Q15. What does `npm run all` do?
Runs `scripts/start-all.js`, the combined startup supervisor. `npm start` runs `src/rss-monitor/index.js`; `npm run worker` runs `src/worker/index.js --unified-loop`. These mappings are in `package.json`.

### Q16. What is the source of truth?
PostgreSQL for logical posts, jobs and history; filesystem for actual bytes. Metadata and recorded storage operations connect the two. The legacy JSON application remains but is not the active PostgreSQL workflow.

### Q17. Is this event-driven?
Mainly polling-based. Asynchronous events occur in streams and browser operations, but job dispatch is not a message-broker event architecture.

### Q18. Why use a CLI instead of a web UI?
It reduces deployment and UI complexity for a local operator. A web interface would require API design, authentication, authorization and safe exposure of file operations.

### Q19. Trace one post end to end.
`processFeed` → `normalizeRssPost` → `ingestRssPost` → `upsertPost` / link upsert / `planDownloadJob` → `claimNextDownloadJob` → `runStagingPilot` → `downloadCloudfam` → `downloadFile` → `promoteStagedJob` → `completeAutomaticFile` / `completeAutomaticJob`.

### Q20. What design patterns are visible?
Repository pattern for database access, service orchestration for ingestion, dependency injection in worker and downloader tests, supervisor for startup, lease-based ownership, circuit breaker and explicit state transitions. These are descriptions of observed structure, not claims of a formal framework.

## 3. Node.js and JavaScript fundamentals

### Q21. Why Node.js?
The workload is largely I/O-bound: network requests, database queries, browser automation and file streaming. Node's asynchronous APIs are suitable. CPU-intensive work can still block the event loop; Node is not automatically faster than other runtimes.

### Q22. What is the event loop?
It coordinates asynchronous callbacks and promise continuations on the JavaScript thread. I/O can proceed outside that thread. A long synchronous loop delays timers, heartbeat callbacks and progress updates.

### Q23. Is Node single-threaded?
JavaScript normally executes on one thread per process; Node also uses OS asynchronous I/O and a libuv thread pool for certain operations. The monitor and worker are separate processes, not worker_threads.

### Q24. What does async/await do?
An async function returns a promise; await suspends that function until settlement, without blocking the entire event loop. It does not automatically make sequential operations parallel.

### Q25. Why use Promise.allSettled?
The scheduler handles a group of feed operations without treating one rejection as failure of the whole group. Inspect `src/rss-monitor/scheduler.js`. Unlike Promise.all, allSettled reports every outcome.

### Q26. What is backpressure?
A slow disk must not cause unbounded buffering from a fast network. Node streams and `pipeline` coordinate flow and propagate errors. `httpDownloader.js` uses `Readable.fromWeb`, a Transform and a write stream.

### Q27. Why not download into a Buffer?
Memory would grow with file size. Streaming keeps memory tied mainly to buffers and concurrent streams, rather than the full file size.

### Q28. How is cancellation propagated?
AbortController/AbortSignal are passed to fetch, pipeline, sleep and worker heartbeat paths. Cancellation is cooperative; it is not a guarantee that every filesystem or database operation instantly stops.

### Q29. Why use CommonJS and dynamic import?
`package.json` specifies commonjs; most modules use require. `p-retry` is loaded with dynamic import in retry modules, allowing an ESM dependency to be used from CommonJS.

### Q30. What is dependency injection here?
`runWorkerCycle` accepts alternate stage/promote implementations; `runWorkerLoop` accepts refresh/cycle/wait; `downloadFile` accepts an HTTP agent factory. Tests can replace external operations without real premium sessions.

### Q31. Why use a lockfile and npm ci?
The package lock records resolved dependencies; npm ci installs from it and rejects mismatches. This improves reproducibility, not security by itself.

### Q32. What are the major dependencies?
`pg` for PostgreSQL; `fast-xml-parser` for XML; `cheerio` for HTML; `playwright` for browser automation; `undici` for HTTP; `p-retry` for retries; `dotenv` for config; `proper-lockfile` and `write-file-atomic` for local locking and atomic writes; `node-pg-migrate` for migrations. See package.json for exact versions.

## 4. PostgreSQL schema and SQL

### Q33. Why migrate from JSON?
JSON is simple for a small single-process tool but concurrent read-modify-write, relational queries and recovery become difficult. PostgreSQL provides transactions, constraints, indexes and row-level locks. It adds setup and operational complexity.

### Q34. Why PostgreSQL rather than SQLite?
SQLite could be sufficient for a local tool and is a valid alternative. PostgreSQL provides the row-level locking and SKIP LOCKED queue pattern used here. This is a design trade-off, not proof SQLite cannot support reliable jobs.

### Q35. What are the core tables?

| Table | Responsibility |
|---|---|
| websites, feeds | Source catalog and polling configuration |
| posts, post_feeds | Canonical posts and feed memberships |
| hosts, host_domains, post_links | Provider catalog and extracted links |
| download_jobs | Job lifecycle, ownership and retry scheduling |
| download_files, download_attempts | Per-file progress and attempt history |
| storage_locations, file_locations | Physical location records |
| storage_operations | Recoverable filesystem operation state |
| post_status_history | Post lifecycle audit |
| website_domains, feed_url_history, post_url_history | Domain and URL history |
| collections, collection_posts, collection_aliases, collection_suggestions | Logical grouping schema |
| external_transfer_records | External transfer bookkeeping |

### Q36. Explain relationships.
Website to feeds and posts is one-to-many; posts to feeds is many-to-many via post_feeds; post to links and historical jobs is one-to-many; jobs to files and attempts are represented by related records. Consult migrations for exact foreign keys rather than assuming every association is mandatory.

### Q37. How do you uniquely identify a post?
The database enforces UNIQUE(website_id, external_post_id) and unique_id uniqueness. The normalizer extracts a numeric external ID from a `/topic/` path and constructs an internal ID using website database ID. Management also accepts website-code-based lookup identifiers. A title or changing URL is not the primary identity.

### Q38. Why a junction table?
The same post can appear in multiple feeds. `post_feeds` has a composite primary key (post_id, feed_id), avoiding duplicate memberships while preserving discovery history.

### Q39. How do you enforce one active job per post?
The migration creates a partial unique index:
```sql
CREATE UNIQUE INDEX download_jobs_active_post_idx
ON download_jobs (post_id)
WHERE status NOT IN ('completed', 'cancelled');
```
This allows historical completed/cancelled jobs while preventing multiple nonterminal jobs for a post.

### Q40. What is a partial index?
An index containing only rows matching a predicate. The queue has indexes for queued and retryable subsets; this can reduce index size and speed matching queries. Actual query plans need EXPLAIN ANALYZE on representative data.

### Q41. What is a foreign key?
A constraint ensuring referenced records exist. The composite canonical-feed foreign key also enforces that the selected feed belongs to the same website as the post.

### Q42. Why use CHECK constraints?
They reject invalid states and values even if application validation is bypassed. Example: valid post statuses and nonempty IDs. They do not alone enforce every legal transition.

### Q43. What is an upsert?
INSERT ... ON CONFLICT ... DO UPDATE. `repositories/posts.js` uses it for post ingestion; repeated discoveries update the existing record rather than create a duplicate.

### Q44. What is normalization?
Separating distinct entities avoids redundant data and update anomalies. Host details live separately from links, feed memberships separately from posts. Some stored state is deliberately redundant for operational convenience.

### Q45. What is a connection pool?
Reusable database connections reduce connection setup overhead. `database/pool.js` sets max 5, idle timeout 30 seconds and connection timeout 5 seconds. Each process has its own pool.

### Q46. Why use parameterized SQL?
Separates values from SQL syntax, reducing injection risk. Dynamic identifiers need separate validation/quoting; placeholders cannot substitute arbitrary table names.

### Q47. What are migrations?
Versioned schema changes in `migrations/*.cjs`, applied with node-pg-migrate. They make schema evolution reproducible. Back up before destructive migrations; down migrations are not a substitute for data recovery.

### Q48. Explain ACID.
Atomicity: all DB statements in a transaction commit or roll back. Consistency: constraints and correct logic preserve invariants. Isolation: concurrent transactions are controlled. Durability: committed data survives supported database failures. Filesystem writes are outside PostgreSQL ACID.

### Q49. How are transactions implemented?
`withTransaction` obtains a client, BEGINs, sets local lock/statement timeouts (5s/30s defaults), runs a callback, COMMITs or ROLLBACKs, and releases the client. Failed rollback discards the client. All statements must use the same client.

### Q50. What isolation level is used?
The wrapper issues BEGIN without explicitly setting an isolation level. PostgreSQL normally defaults to READ COMMITTED, unless server/session configuration changes it. Do not claim SERIALIZABLE.

### Q51. What happens on deadlock?
PostgreSQL aborts a transaction. `withRetryableTransaction` retries SQLSTATE 40P01 (deadlock) and 40001 (serialization failure), with bounded randomized exponential backoff. It does not retry every SQL error. Keep retried callbacks free of non-idempotent external effects.

## 5. RSS ingestion and scheduling

### Q52. What is RSS?
An XML syndication format containing feed items, typically title, link, publication date and description. The current parser expects RSS channel/item structure; it does not implement a general Atom parser despite accepting Atom MIME types in HTTP.

### Q53. How are links extracted?
`extractPostLinks` uses Cheerio to inspect anchor href attributes, validates HTTP(S) URLs without embedded credentials and deduplicates exact strings using a Set. This is not a universal URL canonicalizer.

### Q54. How are posts selected?
`selectLatestItems` sorts by publication date descending and slices to a configured limit. Invalid dates sort last. The worker later orders queued work oldest-first within priority. Discovery order and download order are distinct.

### Q55. What if a feed changes its domain?
Domain and URL history are stored separately. The migration service maps existing feeds and tracks URL changes without treating the website as a completely new identity. See `database/services/feedMigration.js` and `postUrlTracking.js`.

### Q56. What if a feed is malformed?
The processor rejects DOCTYPE and unsupported channel/item structures. Invalid post URL/title/ID cannot be normalized. Fetch errors and feed failure state are handled separately. Read `processor.js` and `fetcher.js`.

### Q57. What protections exist in the RSS fetcher?
Timeout and response size limits, at most five redirects, HTTP(S) URL checks, no embedded credentials and no HTTPS-to-HTTP redirect downgrade. It does not provide the native provider downloader's public-only DNS policy.

### Q58. What if one feed fails?
The scheduler uses settled outcomes for concurrent feed processing and logs failures; other feeds can continue. This is isolation of errors, not an uptime guarantee.

### Q59. How is ingestion atomic?
`ingestRssPost` wraps post upsert, URL tracking, link upsert, reactivation and job planning in a retryable transaction when no client is supplied. A failure rolls back the related DB changes.

### Q60. What if new links arrive for a failed post?
The planner compares prior eligible link IDs with current links for the job's existing host; failed/partial/interrupted jobs can be requeued when meaningful new links arrive or the post is reactivated. It does not interrupt downloading jobs.

### Q61. How is a host selected?
Eligible links require enabled host, automatic download enabled and unknown/available link status. Sort by host priority ascending, host ID, link position and ID. No eligible host results in a job without a preferred automatic host.

### Q62. Can polling miss posts?
Yes. A feed can remove items before the next poll, or the configured latest-item limit can exclude older entries. No complete historical crawling guarantee exists. Proposed improvement: conditional requests, pagination/backfill where supported and monitoring feed lag.

## 6. Job queue, concurrency and leases (highest priority)

### Q63. Why a database-backed queue instead of Redis?
Jobs and related records can be written in one database transaction, simplifying consistency and reducing infrastructure. Polling and contention can become costly at scale. Redis or a broker could be considered later, with an outbox to coordinate DB changes.

### Q64. What is a race condition?
Outcome depends on timing of concurrent operations. Two workers reading the same queued job and then updating it independently could both download it.

### Q65. How does claimNextDownloadJob prevent this?
It selects an eligible post with `FOR UPDATE OF p SKIP LOCKED`, then locks the job with `FOR UPDATE SKIP LOCKED`, reserves provider trial if necessary and updates status and ownership within a transaction. The claim is committed before the long transfer.

### Q66. What is SKIP LOCKED?
Rather than wait on a row locked by another transaction, the query skips it. Useful for queues; not appropriate for queries that require a complete consistent result set. It can sacrifice strict global ordering under contention.

### Q67. What is the exact ordering?
`dj.priority ASC, p.published_at ASC NULLS LAST, dj.id ASC`. Lower numeric priority first, then older publication date, then job ID. Only eligible rows are considered; locks may cause skipping.

### Q68. Why lock post before job?
Post-level decisions include manual reservations, completion and active-job creation. A consistent lock order reduces races and deadlock risk. Provider health code explicitly expects job lock before host lock. This is not proof that all possible lock cycles are eliminated.

### Q69. What is a lease?
A time-limited ownership record. Claim sets worker ID, random UUID claim token, claimed/heartbeat timestamps and expiry. Defaults in heartbeat code are 120-second lease and 30-second renewal interval. Configuration can change them.

### Q70. Why not keep a DB transaction open for the entire download?
Large transfers could hold locks and connections for minutes or hours, harming concurrency and recovery. A durable lease permits short transactions around state updates instead.

### Q71. What is a fencing token?
A token identifying a specific ownership epoch. `requireActiveClaim` checks active ownership before guarded updates. A stale worker cannot safely update DB state using its old token. Filesystem effects still need independent safeguards.

### Q72. What if the worker dies?
Heartbeat stops; expiry makes the job recoverable. `recoverExpiredJobs` handles expired downloading rows; `recoverInterruptedJobs` runs bounded batches. Partial bytes may be reused after validation.

### Q73. What if the worker loses its DB connection?
Heartbeat ownership may no longer be confirmed; the worker aborts its guarded work. Recovery is required rather than assuming ownership. Network partitions can leave external effects; do not promise perfect exactly-once execution.

### Q74. Is the system exactly once?
No end-to-end exactly-once guarantee. It aims for duplicate-resistant logical state and recoverable/idempotent operations. Retries can repeat network requests and file work.

### Q75. What is idempotency?
Repeating an operation should have the same intended logical effect. Upsert and unique constraints support repeat ingestion; completed promotion detection and identity checks support safe recovery. Not every external operation is idempotent.

### Q76. How does manual reservation interact with automatic claims?
Candidate query excludes posts with manual_reserved_at. Reservation and claim operations use database coordination. Inspect `repositories/manualReservation.js`, `management/manualQueue.js` and `tests/database/manual-reservation.test.js`. Live reservation races remain documented as unverified.

### Q77. Can multiple workers run on multiple machines?
The database claim primitive supports competing claimers, but the current application also uses local storage, machine configuration, browser profile and process/advisory locks. Do not claim a supported distributed deployment. Verify startup restrictions before any concurrency experiment.

### Q78. What is the difference between post, job, file and attempt?
Post is the logical content; job is an execution request; file tracks one transfer; attempt records an individual try. A post can remain pending while a job is partial or failed. Historical jobs can exist after completion.

### Q79. What does a completed job mean?
The automatic completion repository checks relevant file records and ownership before recording job/post completion. Manual completion is operator confirmation and has different guarantees. Read `repositories/completion.js`.

### Q80. How does intentional redownload work?
The schema and management redownload workflow allow explicit new work for completed posts. Claim eligibility includes completed posts with is_redownload. Promotion uses a separate redownload-job folder rather than overwriting the original. This is not ordinary duplicate ingestion.

## 7. HTTP downloads, resume and browser automation

### Q81. Why Playwright plus native HTTP?
Playwright resolves an authorized provider download and filename using a saved browser session. Native HTTP then streams bytes with explicit resume, metadata and retry control. Browser automation is not the main bulk transfer mechanism.

### Q82. What is a signed URL?
A provider-issued URL containing temporary authorization. It may expire and must not be logged or shared. The original source URL is the persistent identity; the direct URL is replaceable.

### Q83. What happens when the signed URL expires?
HTTP 401/403 maps to SIGNED_URL_REJECTED with renewUrl. `downloadCloudfam` clears resolved details and obtains another URL within its retry budget; default maximum renewals is two. Filename consistency is checked.

### Q84. How does resume work?
The downloader finds a `.part` file and metadata, validates original source and filename, then sends Range and If-Match using the saved strong ETag. It requires HTTP 206 and validates Content-Range, Content-Length, total size and ETag before appending.

### Q85. Give a concrete resume example.
For a 1000-byte file with 400 bytes retained, send `Range: bytes=400-` and `If-Match: "saved-etag"`. Expect 206, Content-Range `bytes 400-999/1000` and length 600. A different ETag or wrong range is rejected.

### Q86. Why require a strong ETag?
It is a server-provided representation validator. A weak ETag cannot establish byte-for-byte equivalence for this resume strategy. An ETag is not necessarily a cryptographic checksum.

### Q87. What if the server ignores Range?
A resume expects 206; a 200 response is rejected rather than appended to the existing bytes. This prevents accidental duplication/corruption.

### Q88. What if the partial file already has the full expected length?
The implementation requests the final byte range to revalidate remote identity, cancels the response body and finalizes the existing partial file if checks succeed. See `httpDownloader.js`.

### Q89. Why Accept-Encoding: identity?
Compressed transfer representations complicate byte offsets and content-length validation. The downloader requests identity encoding and rejects unexpected encodings.

### Q90. How do you detect incomplete or excessive data?
Validate content length and range, track received bytes, reject overflow and check final file size before finalization. A stream error preserves partial data. Size and ETag checks do not prove authenticity of the remote content.

### Q91. What does multipart mean here?
A post can have multiple provider file links. It does not mean parallel HTTP range segmentation of a single file. The active worker stages files in a job; legacy multipart helpers also exist.

### Q92. What is progress checkpointing?
`createProgressCheckpoint` throttles reporting (default 2000ms) and allows forced checkpoints. This reduces database writes while tracking actual written bytes. A crash may leave the filesystem ahead of the last DB checkpoint.

### Q93. How are browser credentials stored?
The documented browser profile is `.auth/cloudfam`, reused across sessions. Authentication is interactive and success is not independently verified by the auth command. Never commit the profile or premium key.

### Q94. Why only Cloudfam automatic downloads?
The provider-specific resolver is implemented for Cloudfam. Other hosts are cataloged/manual-only. A future provider interface could separate resolve, authenticate, error mapping and transfer policy.

## 8. Retries and circuit breaker

### Q95. What is the difference between immediate and persistent retry?
Immediate retry repeats an operation inside the current process using p-retry. Persistent retry stores retry mode and next_retry_at on a job so another cycle can retry after restart. Transaction retries are a third independent layer.

### Q96. What is exponential backoff?
Increasing delay between attempts reduces pressure during outages. `executeWithRetry` defaults to five retries, 2-second minimum and 60-second maximum p-retry timeout, factor two. Retry-After can add a separate wait. Do not assume these are the persistent job retry timings.

### Q97. Which errors should not be retried automatically?
Missing files, unsafe destinations, identity mismatch and permission errors generally require manual resolution. Temporary network failures and rate limits may be retried. Exact classification differs between HTTP attempt and job-level layers.

### Q98. What is Retry-After?
An HTTP header expressing delay in seconds or an HTTP date. The parser converts it to milliseconds. Immediate retries reject excessive delays (default maximum 300000ms); persistent scheduling can honor longer valid delays.

### Q99. How are browser timeouts handled?
`allowJobRetry` limits automatic BROWSER_TIMEOUT retries using a persistent lifetime retry counter (threshold five). Other retryable errors are not subject to that same cap. Browser timeout does not normally increase provider circuit failures.

### Q100. What is a circuit breaker?
Provider-wide protection that stops claiming jobs when a host appears unhealthy. States: closed (normal), open (cooldown), half_open (single trial), paused (manual or certain serious errors).

### Q101. What opens the circuit?
`providerHealth.js` opens after three qualifying failures or immediately on rate limiting. Network/server/timeout codes qualify; missing files and ambiguous browser failures generally do not. Certain startup/security/authentication codes pause it.

### Q102. How does it recover?
After cooldown, a claimant reserves a trial token under host row lock. A successful trial closes/reset the circuit; qualifying trial failure doubles cooldown up to 1800 seconds. Default reset cooldown is 300 seconds. Trial ownership is checked against the active job.

### Q103. Why not open on every failure?
A deleted individual file is not evidence the entire provider is unavailable. Distinguishing local, per-file and provider-wide failures avoids blocking unrelated jobs.

### Q104. Is a circuit breaker a rate limiter?
No. It reacts to failures. A rate limiter proactively controls request frequency. A provider-wide rate limiter could be added if workload grows.

### Q105. What is a retry storm?
Many jobs retrying simultaneously during an outage, increasing load. Backoff, jitter, cooldown and bounded retries mitigate it. A universal retry budget and explicit rate limits are potential improvements.

## 9. Storage, integrity and crash recovery

### Q106. Why separate staging and final directories?
Incomplete or unverified files should not appear as completed downloads. Staging isolates temporary data and provides recovery evidence before final publication.

### Q107. What is the active promotion algorithm?
`promoteStagedJob` claims a staged job, checks storage and file identity, computes SHA-256, creates or validates a storage operation, hardlinks the staged file into final storage, verifies inode/device/size, records completion, then completes the job. Staging is retained for verification/cleanup.

### Q108. Why hardlinks?
A hardlink creates another directory entry for the same underlying inode, avoiding a full byte copy. It requires the same filesystem. Removing one link does not delete bytes while another link remains. Modifying either linked file modifies shared content; final/staging files must be treated carefully.

### Q109. Why not overwrite an existing destination?
An existing file may belong to another job or user. Promotion accepts EEXIST only if identity checks show the same inode/device/size. Otherwise it fails rather than overwrite.

### Q110. What is SHA-256 used for?
A local digest of the staged file is recorded in storage operation and completion data. It helps detect identity changes and verify stored copies. It is not proof that the provider supplied the intended content unless compared with a trusted external digest. BLAKE3 is deferred.

### Q111. Why record storage operations?
Database rollback cannot undo a hardlink. Recording intent and operation identity enables retry/reconciliation after interruption. The workflow uses prepared, in_progress, filesystem_completed and committed states; inspect the storage repository and completion code for transitions.

### Q112. Crash after hardlink but before DB commit: what happens?
The file may exist while the database transaction rolled back. A subsequent eligible promotion can reuse the recorded operation and accept the existing destination only if identity matches. Not all failed promotions are automatically retried; some require explicit recovery.

### Q113. Crash after staging but before promotion?
A successfully staged job is held as partial/manual with PILOT_AWAITING_PROMOTION. `recoverBeforeWork` looks for matching complete staged records and can resume promotion. Arbitrary manual failures are not automatically promoted.

### Q114. Crash halfway through downloading?
Partial file and metadata remain. Recovery checks existing staged records and partial snapshots; the native downloader validates identity before resuming. See `stagedRecovery.js` and `tests/database/worker-staged-recovery.test.js`.

### Q115. What if disk space runs out?
Storage health and per-transfer remaining-byte checks include a configurable buffer (default 5 GiB in diskSpace.js). ENOSPC maps to DISK_FULL. Checks are not reservations; another process can consume space after a check.

### Q116. How are path traversal and symlinks handled?
Filename and relative path validation, checkedPath with lstat and rejection of symlink path components, and destination identity checks reduce unsafe file operations. This is not a proof against hostile concurrent local filesystem mutation (TOCTOU).

### Q117. What if staging and final are on different drives?
Hardlink promotion cannot work across filesystems. Current documentation requires same filesystem. A future cross-device workflow would need copy-to-temp, digest verification, durable publication and safe cleanup.

### Q118. Why not delete staging immediately?
Retaining staging gives recovery/verification evidence. Cleanup must verify committed final identity before removing retained files. Inspect `stagingCleanup.js`; do not manually remove active staging directories.

### Q119. What is the difference between atomicity and durability for files?
Atomic publication means observers see a complete entry rather than a partially written destination; durability concerns persistence after power loss. Do not claim universal fsync or power-loss guarantees from hardlinking alone.

## 10. CLI, profiles, backups and security

### Q120. What are the download modes?
`verification.js` supports manual (interactive pause), delayed (timed pause) and automatic (no pause). These are worker verification modes, distinct from the separate manual browser-download queue.

### Q121. What does manual completion guarantee?
The operator confirms a post is complete. It is not equivalent to automated remote identity verification. Manual file registration/import is a separate management workflow.

### Q122. How are profiles isolated?
`scripts/profile.js` creates separate databases and per-profile staging/download/backup paths, and switches active .env configuration. The browser authentication profile is shared; this is not strong tenant isolation. New profile databases can share the application DB role.

### Q123. How does profile switching avoid active services?
The script checks PostgreSQL advisory locks for monitor/worker before changing profiles. Advisory locks are cooperative, session-scoped mechanisms; every participant must honor the protocol.

### Q124. How is initial setup performed?
`scripts/setup.js` provisions a local database and application role, applies migrations, registers hosts and stores configuration. Existing .env is treated as already configured. Administrator credentials and provisioning data are sensitive.

### Q125. How are backups made?
`database/backup.js` runs pg_dump custom format, verifies via pg_restore, computes digest and manages backup metadata/retention. Restore uses pg_restore with exit-on-error and single-transaction. Database backup does not contain downloaded files or browser sessions.

### Q126. Is backup verification equivalent to disaster recovery?
No. Archive validation and digest checks help detect corruption; a restore drill into a separate database and verification of data/files is required to establish recovery capability.

### Q127. How is command injection reduced?
Backup utilities use spawn with shell:false and argument arrays. SQL uses parameters for values and validation for dynamic identifiers. Avoid concatenating untrusted shell commands.

### Q128. What is SSRF and how is it mitigated?
Server-side request forgery means attacker-controlled URLs cause requests to unintended internal services. Native provider transfer uses publicDownloadUrl.js: HTTPS-only, no literal IP/credentials/ports/fragments, conservative public IPv4 DNS checks, and exact checked DNS results for sockets. Native transfer rejects redirects. This does not cover all browser or RSS fetch paths.

### Q129. What is DNS rebinding?
A hostname can resolve differently over time. Validating one lookup then connecting via another can undermine validation. The public lookup supplies the checked addresses directly to the socket connection. This is a defense for that specific path, not universal isolation.

### Q130. How are sensitive logs handled?
`downloadFailure.js` maps errors to fixed messages rather than persisting raw browser errors that may contain signed URLs. Review all other logging paths before claiming complete secret redaction.

### Q131. What security limitations remain?
README reports nine previously known npm audit findings (8 high, 1 moderate) in Cheerio dependency tree; no fresh audit was run here. Browser and RSS network paths are not a comprehensive sandbox. Local provisioning secrets and browser sessions need protection. Avoid public deployment until reviewed.

### Q132. What are collections?
Logical grouping of posts using collection tables, aliases and memberships. Suggestions schema exists but automated suggestions and physical organization are deferred. Do not describe collections as automatic file categorization.

## 11. Testing and debugging

### Q133. What test framework is used?
Node's built-in node:test. `npm test` runs tests/*.test.js; `npm run test:db` runs tests/database/*.test.js with test concurrency one; `npm run test:all` runs both sequentially.

### Q134. How are production data protected during tests?
`pool.js` requires dedicated database rss_download_manager_test and user rss_test in test mode; normal execution rejects the test database. Setup does not automatically create the test DB.

### Q135. What are unit versus integration tests?
Unit tests isolate logic such as range parsing or retry classification; integration tests exercise components together, such as real PostgreSQL claims. A test file name alone does not prove every scenario is covered.

### Q136. Where should you study concurrency tests?
`tests/database/concurrency.test.js`, `manual-reservation.test.js`, `oldest-first.test.js` and `provider-circuit.test.js`. Read assertions and fixtures, then reproduce them in a dedicated test database.

### Q137. How do you test resume without real provider credentials?
Use controlled synthetic HTTP responses or dependency-injected test components. See `tests/http-downloader.test.js`, `stream-recovery.test.js` and `tests/database/worker-staged-recovery.test.js`. Do not use private files as fixtures.

### Q138. How do you test crash recovery?
Study `worker-crash-recovery.test.js`, `worker-promotion.test.js`, `worker-cleanup.test.js`. Simulate expired leases and interrupted storage operations; assert no false completion and correct retained data.

### Q139. What if a test passes alone but fails in the suite?
Investigate shared state, timing, order dependence, resource leaks and cleanup. README explicitly notes an intermittent legacy integration test; an isolated pass does not prove a clean suite.

### Q140. How many tests pass?
This review did not execute tests. The archive contains test suites but cannot establish a current passing count. Run the full suite and retain the output before interviews.

### Q141. How would you debug a stuck job?
Inspect CLI topic/progress/attempts, job status, retry_mode, next_retry_at, lease expiry, host circuit and storage availability. Then inspect staging metadata and logs. Do not edit production DB rows blindly.

### Q142. What is observability?
Understanding system state through logs, metrics and traces. The project provides CLI status, attempt records and activity logs. Centralized metrics, tracing and alerts are proposed improvements, not implemented services.

## 12. System design and scaling follow-ups

### Q143. What are the bottlenecks?
Likely provider/browser latency, network bandwidth, disk throughput, sequential worker processing and database polling. Measure before ranking them. The active worker loop processes a cycle at a time.

### Q144. How would you scale to many feeds?
Partition scheduling, use bounded concurrency, conditional HTTP requests where supported, due-feed indexes and jitter. Measure ingestion lag and DB load. These are proposals.

### Q145. How would you scale to many download workers?
Separate browser sessions and storage ownership, define worker identity, enforce distributed leases and fencing, use shared/object storage with a suitable promotion protocol, and add per-provider concurrency/rate limits. Current local design does not establish distributed readiness.

### Q146. When would you introduce Kafka or RabbitMQ?
When independent consumers, throughput or event replay justify operational complexity. A broker alone does not solve deduplication or atomic DB+message publication; consider a transactional outbox.

### Q147. How would you expose an API?
Introduce authenticated endpoints for feed management, job listing and retry; validate ownership, authorize every action, paginate results and avoid exposing signed URLs. Keep downloads asynchronous and return job IDs. No REST API is currently implemented.

### Q148. How would you deploy it?
For local use, run Node processes and PostgreSQL with persistent directories. Future container deployment requires browser dependencies, persistent volumes, secrets, health checks and safe shutdown. Public cloud deployment is deferred.

### Q149. How would you handle millions of jobs?
Measure query plans, add targeted indexes, paginate, archive old attempts, monitor vacuum and lock contention, and consider partitioning only when justified. Avoid claiming current benchmarks.

### Q150. How would you add monitoring?
Track queue depth, oldest pending age, feed lag, throughput, error codes, retry counts, lease loss and storage free space. Alert on sustained failures; redact secrets. Prometheus/Grafana are possible future tools.

### Q151. How would you improve security first?
Resolve known dependency findings, review all URL fetch paths and redirect policies, isolate browser/network access, minimize credentials, verify filesystem race protections and add adversarial tests. Do not expose the service publicly before this work.

### Q152. What would you redesign?
Separate provider adapters, simplify pilot naming/state semantics, reduce filesystem I/O inside DB transactions where safe, strengthen recovery documentation, add bounded retry budgets and consistent observability. Explain trade-offs rather than proposing a rewrite for its own sake.

## 13. Source-based code reading order

| Order | Files | Exercise |
|---|---|---|
| 1 | package.json, README.md, COMMANDS.md | Explain actual startup commands and documented limitations |
| 2 | src/rss-monitor/index.js, scheduler.js, processor.js, fetcher.js | Trace one feed item |
| 3 | migrations/* | Draw schema and identify constraints |
| 4 | src/database/pool.js, transaction.js | Explain client lifetime and rollback |
| 5 | src/database/services/rssIngestion.js, downloadJobPlanner.js | Trace repeat ingestion and new links |
| 6 | src/database/repositories/posts.js, links.js, downloads.js | Reproduce claim query and eligibility |
| 7 | src/worker/index.js, unifiedWorker.js, heartbeat.js | Trace ownership and cancellation |
| 8 | src/worker/stagingPilot.js, stagedRecovery.js | Trace file progress and failure |
| 9 | src/downloader/cloudfam.js, cloudfamDownloader.js, httpDownloader.js | Explain Range and ETag |
| 10 | src/downloader/downloadRetry.js, httpErrors.js, publicDownloadUrl.js | Explain retries and security |
| 11 | src/database/repositories/providerHealth.js, src/worker/retryPolicy.js | Draw circuit transitions |
| 12 | src/worker/promotePilot.js, recoveryCycle.js, stagingCleanup.js | Explain crash windows |
| 13 | src/database/repositories/completion.js, storage.js | Explain completion invariants |
| 14 | src/management/index.js, manualQueue.js, scripts/profile.js | Understand operator actions |
| 15 | src/database/backup.js, tests/database/* | Explain verification and tests |

## 14. Practical learning plan (14 days)

- Day 1: Run the application with synthetic authorized data; draw architecture from memory.
- Day 2: Learn RSS parsing and trace one item through normalization.
- Day 3: Draw tables, primary/foreign keys and partial unique indexes.
- Day 4: Learn PostgreSQL transactions and reproduce an upsert in a scratch DB.
- Day 5: Reproduce a two-session row-lock/SKIP LOCKED experiment using synthetic rows.
- Day 6: Trace claim tokens, heartbeat and expiry; explain stale worker rejection.
- Day 7: Learn Node streams and write a small local stream-copy program.
- Day 8: Study Range, Content-Range and ETag with a synthetic HTTP server.
- Day 9: Trace immediate retry, persistent retry and provider circuit separately.
- Day 10: Draw staging/promotion states and simulate a crash in a test directory.
- Day 11: Study manual reservations, redownloads, profiles and backups.
- Day 12: Review security limitations and run dependency audit locally.
- Day 13: Run tests against a dedicated database; record actual results and failures.
- Day 14: Mock interview: explain the project without notes, then open code to defend answers.

## 15. Quick mock interview and self-assessment

Answer without notes. If you cannot explain a concept, return to the corresponding source file rather than memorizing the paragraph.

- [ ] Explain architecture in 30 seconds and two minutes.
- [ ] Draw the schema and explain why one active job per post is enforced.
- [ ] Explain two workers competing for the same job.
- [ ] Explain why a lease is not a permanent lock.
- [ ] Explain what happens if a stale worker resumes.
- [ ] Explain HTTP 200 vs 206 and strong ETag validation.
- [ ] Explain backpressure and why streaming matters.
- [ ] Distinguish immediate retry, persistent retry and transaction retry.
- [ ] Draw closed/open/half-open/paused circuit transitions.
- [ ] Explain crash after hardlink but before DB commit.
- [ ] Explain why SHA-256 is not a trusted provider checksum.
- [ ] Explain why the system is not exactly-once or distributed-ready.
- [ ] Explain manual completion limitations.
- [ ] Identify three security risks and three improvements.
- [ ] Describe your actual AI-assisted development contribution honestly.
- [ ] Show real test output and a reproducible synthetic demonstration.

## 16. Important review findings and limitations

1. Package version is 2.0.0, but README still labels beta.3 and explicitly calls the release beta. Update documentation only after deciding what release guarantees you can support.
2. `stagingPilot.js` persists the stale message “final promotion not implemented” even though `unifiedWorker.js` calls implemented promotion. The hold code PILOT_AWAITING_PROMOTION is meaningful; the text is misleading.
3. README documents unresolved dependency audit findings and outstanding live setup/authentication/circuit/reservation/shutdown verification. These are not independently revalidated here.
4. `npm run release` is documented as legacy packaging that omits migrations/scripts. Use the Git source archive instead.
5. The archive contains legacy JSON modules alongside active PostgreSQL modules. Do not explain the legacy queue as the current default execution path.
6. The source supports a local CLI workflow, not a public REST service, deployed cloud system, fully distributed worker fleet or guaranteed exactly-once transfer.
7. Static inspection was selective across key implementation files; not every line, migration or test assertion was audited. No dependencies were installed, database provisioned, tests executed or provider contacted. This guide is a learning resource, not certification.

## Final interview principle

For every resume claim, be able to answer: What problem does it solve? Where is it implemented? What happens on failure? What invariant does it protect? What is its limitation? What would you change at larger scale?
