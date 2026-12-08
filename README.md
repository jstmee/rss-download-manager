# RSS Download Manager

PostgreSQL-based RSS monitoring, automatic downloading and manual download tracking for files you own or are authorized to download. Current development version: 1.1.0; v2.0.0 release pending final verification.

## Quick reference

Run commands from the project directory in Windows CMD.

| Command | Purpose |
|---|---|
| `npm run all` | Run monitor and worker together |
| `npm start` | RSS monitor only |
| `npm run worker` | Download worker only |
| `npm run stats` | Post and job totals |
| `npm run manage -- topic 149842` | Search external topic ID across websites |
| `npm run manage -- topic example_149842` | Search a specific website |
| `npm run manage -- help` | Management command reference |
| `npm run backup` | Create database backup |

Press Ctrl+C to stop services. Allow shutdown to finish before closing the terminal. The worker checks for jobs every five seconds by default, logging an idle message once per idle period. RSS monitoring continues independently of downloads.

## Fresh installation

1. Install Node.js 26 or later, npm, Git and PostgreSQL (including `psql`, `pg_dump`, `pg_restore` on PATH). PostgreSQL 19 was used in development.
2. Clone your repository and check out the intended development or release branch. Run `npm ci` from its root (requires the committed lockfile), then `npx playwright install chromium`.
3. Open `psql -U postgres` and create separate roles and databases. Execute each statement separately. Replace placeholder passwords with unique strong passwords; do not commit them.

```sql
CREATE ROLE rss_app LOGIN PASSWORD 'REPLACE_APP_PASSWORD';
CREATE ROLE rss_test LOGIN PASSWORD 'REPLACE_TEST_PASSWORD';
CREATE DATABASE rss_download_manager_dev OWNER rss_app ENCODING 'UTF8';
CREATE DATABASE rss_download_manager_test OWNER rss_test ENCODING 'UTF8';
REVOKE CONNECT ON DATABASE rss_download_manager_dev FROM PUBLIC;
REVOKE CONNECT ON DATABASE rss_download_manager_test FROM PUBLIC;
```

4. Create `.env` in the project root:

```dotenv
PGHOST=localhost
PGPORT=5432
PGDATABASE=rss_download_manager_dev
PGUSER=rss_app
PGPASSWORD=REPLACE_APP_PASSWORD
WORKER_MACHINE_ID=local-windows-01
WORKER_DOWNLOAD_DIRECTORY=./downloads
WORKER_STAGING_DIRECTORY=./downloads-staging
WORKER_POLL_INTERVAL_MS=5000
WORKER_LEASE_SECONDS=120
WORKER_HEARTBEAT_INTERVAL_MS=30000
RSS_POLL_INTERVAL_MS=10000
RSS_FETCH_TIMEOUT_MS=30000
RSS_MAX_CONCURRENT_FEEDS=3
RSS_MAX_POSTS_PER_FEED=20
RSS_MAX_RESPONSE_BYTES=5242880
DB_BACKUP_KEEP=7
```

Use separate download and staging directories on the same filesystem for hardlink promotion. Keep the machine ID and registered roots stable. Do not change them while jobs are active. Optional `DB_BACKUP_DIRECTORY` overrides the default `backups/database`.

5. Create `.env.test` with the same connection keys but `PGDATABASE=rss_download_manager_test`, `PGUSER=rss_test`, and the test password. Never use the live database for tests.

```cmd
npm run db:check
npm run db:up
npm run db:test:check
npm run db:test:up
```

These are schema migrations, not imports of the old JSON data. Keep old files and databases separately. Do not run `db:down` as a routine recovery command.

## Configure websites and hosts

The following examples use fictional domains and IDs. Substitute your own authorized feeds and IDs returned by the CLI.

```cmd
npm run manage -- add-website example "Example Website" example.com
npm run manage -- websites
npm run manage -- add-feed 1 news https://example.com/rss 60
npm run manage -- feeds
npm run manage -- add-host cloudfam Cloudfam
npm run manage -- hosts
npm run manage -- add-domain 1 cloudfam.io
npm run manage -- refresh-hosts
```

`add-host` creates a manual-only host. Cloudfam must also have automatic downloading enabled in the database before the worker can use it. On a fresh database, after registering Cloudfam, an administrator of the application database can run the following SQL (only if you have a valid premium account):

```sql
UPDATE hosts SET automatic_download_enabled = true, priority = 1 WHERE code = 'cloudfam';
```

Run `npm run manage -- refresh-hosts` afterward. Other providers should remain manual-only unless an appropriate downloader is implemented. The existing `db:seed` command can also populate the catalog from local seed configuration; consult the actual `scripts/seed-database.js` for its format. Never commit real seed URLs or credentials. Feed polling intervals are seconds, distinct from the scheduler polling interval in `.env`.

Other catalog commands (prefix each with `npm run manage --`): `enable-feed ID`, `disable-feed ID`, `enable-host ID`, `disable-host ID`, `add-domain HOST_ID DOMAIN`, `refresh-hosts`. For website domain migration use the existing `db:migrate-domain` workflow with complete feed mappings; do not create a duplicate website merely because its domain changes.

## Cloudfam authentication

Use your own premium key. Initialize the persistent Chromium profile through the existing visible-browser diagnostic script (`node scripts/test-cloudfam.js "YOUR_AUTHORIZED_CLOUDFAM_URL"`), if present in your checkout. Close the overlay and enter the key when requested. The diagnostic may download a file. Subsequent worker sessions reuse `.auth/cloudfam`. Stop other browser sessions using that profile first. Never commit the profile or key. If authentication expires, repeat the initialization. The native downloader obtains a signed URL and supports Range-based resume when identity checks succeed.

## Daily management

The following commands are arguments to `npm run manage --` unless otherwise stated. Replace example identifiers with actual records.

| Command | Purpose |
|---|---|
| `stats` | Counts |
| `pending`, `completed`, `ignored` | Post lists |
| `queued`, `failed`, `partial`, `interrupted`, `downloading`, `no-host`, `retry-scheduled` | Job lists |
| `topic 149842` | Readable post, all links grouped by host and statuses |
| `topic example_149842` | Website-specific lookup |
| `topic example 149842` | Equivalent website-specific lookup |
| `topic example_149842 --details` | Full records |
| `search "Example title"` | Search titles |
| `info example_149842` | Post information |
| `links example_149842` | Link IDs and statuses |
| `files example_149842` | Recorded files |
| `history example_149842` | Post status history |
| `progress example_149842` | Job progress |
| `attempts example_149842` | Attempt history |
| `retry example_149842` | Requeue eligible failed job |
| `retry-failed` | Preview bulk retry |
| `retry-failed confirm` | Apply bulk retry |
| `retry-provider cloudfam` | Preview provider retry |
| `retry-provider cloudfam confirm` | Apply provider retry |
| `provider-health` | Circuit breaker state |
| `pause-provider cloudfam` | Pause provider |
| `resume-provider cloudfam` | Resume/reset provider |
| `unknown-links` | Unrecognized domains |
| `dead-links` | Dead links and their IDs |
| `restore-link LINK_ID` | Restore a link after verifying it works |
| `disable-link LINK_ID` | Disable a link |
| `ignore example_149842 not-interested` | Ignore post |
| `restore example_149842` | Restore ignored post |

Most list commands accept limit and offset (default 100 and 0). Numeric IDs in post/job commands are internal database IDs; bare external topic numbers are for `topic` searches. Collection, storage and link IDs remain separate. The preferred provider is selected by enabled automatic host priority. Alternative links are not marked downloaded merely because a post is completed. The topic display reports recorded status, not live file existence.

## Manual downloads

Download authorized files using any available host. Use `storage` to find the registered storage ID. Place files within that location and use paths relative to its root:

```cmd
npm run manage -- storage
npm run manage -- register-file example_149842 1 "example-folder/file.zip"
npm run manage -- complete-manual example_149842 confirm
```

Alternatively use `register-folder example_149842 1 "example-folder"` for a folder, instead of registering its files individually. Verify that all intended files are present before confirming completion. Registration checks paths, file sizes and hashes; active downloads must not be modified manually. Do not move files behind the database's back.

## Collections

Collections are logical groups, not physical folders. A post can belong to multiple collections without duplicating its files. Prefix commands with `npm run manage --`.

| Command | Purpose |
|---|---|
| `collections` | List collections |
| `create-collection "Example collection"` | Create |
| `collection-info ID` | Details |
| `collection-posts ID` | Members |
| `assign-collection ID example_149842 example_149843` | Assign posts |
| `remove-collection-posts ID example_149842` | Remove membership |
| `post-collections example_149842` | Memberships |
| `unassigned` | Posts without collection |
| `rename-collection ID "New name"` | Rename |
| `collection-notes ID "Notes"` | Notes |
| `collection-description ID "Description"` | Description |
| `membership-notes ID example_149842 "Notes"` | Membership notes |
| `search-collections "Example"` | Search |
| `collection-stats ID` | Counts |
| `add-alias ID "Alias"`, `aliases ID`, `remove-alias ID ALIAS_ID` | Aliases |
| `merge-collections SOURCE_ID TARGET_ID confirm` | Merge logical groups |
| `set-title example_149842 "Custom title"` | Set display title |
| `reset-title example_149842` | Restore original display title |

## Database backups

```cmd
npm run backup
npm run backup:list
npm run backup:verify -- BACKUP_ID
npm run db:backup:prune
npm run db:backup:daily
```

`daily` creates a backup and prunes older verified backups according to `DB_BACKUP_KEEP` (default 7). `prune` alone previews; `prune -- confirm` applies deletion. Backups include database records, not downloaded files, credentials or the browser profile. Store separate protected copies of those items as appropriate.

For recovery, create an empty separate recovery database owned by the application role, then run:

```cmd
npm run db:backup:restore -- BACKUP_ID rss_download_manager_recovery
```

Never restore into the active or test database. Verify the restored records and filesystem consistency before switching configuration. Stop services before switching databases. Backup scheduling is not installed automatically.

## Troubleshooting

| Symptom | Action |
|---|---|
| No eligible download jobs | Check `stats`, `queued`, `failed`, `no-host`, `retry-scheduled`, `provider-health`. Idle is normal. |
| FILE_GONE / FILE_NOT_FOUND | Confirm unavailable file; permanent failure is not automatically retried. Alternative links remain available. |
| BROWSER_TIMEOUT | Check premium authentication and provider availability. Browser timeout scheduling is bounded by the persisted automatic retry counter. |
| Circuit open | Wait for recovery or resume provider after verifying it is healthy. Do not repeatedly bypass cooldown. |
| Interrupted job | Restart worker; expired claims are recovered and valid partial data can be resumed. |
| Storage offline / disk full | Restore storage availability or free space; preserve partial files. |
| Lock already acquired | Stop duplicate service instances; do not delete locks blindly. |
| No eligible record changed | Check job and post status; the requested mutation may not apply. |

A recorded completed file is not a guarantee of archive extractability. Size, ETag and SHA-256 checks serve different purposes. Do not delete staging data manually while recovery is pending.

## Architecture

```text
RSS feeds -> RSS monitor -> PostgreSQL <- Management CLI
                               |
                         Download worker
                               |
                  Cloudfam browser / native HTTP
                               |
                     staging -> final files
```

- `src/rss-monitor/`: scheduling, fetching and RSS processing.
- `src/database/repositories/`: posts, jobs, links, storage, collections and history.
- `src/database/services/`: ingestion and download job planning.
- `src/worker/`: claims, leases, staging, promotion and recovery.
- `src/downloader/`: browser resolution, HTTP transfer, metadata and retry logic.
- `src/management/`: command parsing and readable output.
- `migrations/`: versioned schema changes.
- `scripts/start-all.js`: combined startup supervisor.
- `tests/database/`: PostgreSQL regression tests.

The legacy JSON application remains in the repository and is not the PostgreSQL source of truth. `npm run legacy:start` is not needed for normal PostgreSQL operation. Do not run it against the same download roots.

## Testing and security

```cmd
npm test
npm run test:db
npm run test:all
```

`test:all` runs both suites and stops on failure. An intermittent legacy integration test has previously passed in isolation after failing in the full suite. Do not treat an isolated pass as a clean full run. Test database guards require the dedicated database and user. Use synthetic test data, never real private files.

```cmd
git ls-files -- ".env" ".env.*" ".auth" "database-seed.json" "backups"
```

Only safe example configuration should be tracked. This check does not inspect Git history. Keep PostgreSQL local or securely networked; do not expose it publicly. Native download URL checks restrict unsafe destinations, but are not a comprehensive browser sandbox. Do not publish signed URLs, passwords or premium keys in logs.

## Release status and deferred work

Core live RSS and download functionality, permanent dead-link handling and idle logging have been verified. Final full regression, active-download graceful shutdown and legacy module removal remain outstanding. Physical file organization, collection suggestions, archive creation/passwords, BLAKE3, Telegram/cloud uploads, dashboard and cloud deployment are deferred. Do not use the legacy release script to publish v2.0.0 until its behaviour has been reviewed.
