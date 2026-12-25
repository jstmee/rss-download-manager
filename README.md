# RSS Download Manager

PostgreSQL-based RSS monitoring, automatic downloading and manual download tracking for files you own or are authorized to download. Version: 2.0.0-beta.3 (prerelease).

## Quick reference

Run commands from the project directory in Windows CMD.

| Command | Purpose |
|---|---|
| `npm run all` | Run monitor and worker together |
| `npm start` | RSS monitor only |
| `npm run worker` | Download worker only |
| `npm run manage -- stats` | Post and job totals |
| `npm run manage -- topic 149842` | Search external topic ID across websites |
| `npm run manage -- topic example_149842` | Search a specific website |
| `npm run manage -- help` | Management command reference |
| `npm run backup` | Create database backup |

Press Ctrl+C to stop services. Allow shutdown to finish before closing the terminal. The worker checks for jobs every five seconds by default, logging an idle message once per idle period. RSS monitoring continues independently of downloads.

## Fresh installation

1. Install Node.js 26 or later, npm, Git and PostgreSQL (including `psql`, `pg_dump`, `pg_restore` on PATH). PostgreSQL 19 was used in development.
2. Clone your repository and check out the intended development or release branch. Run `npm ci` from its root (requires the committed lockfile), then `npx playwright install chromium`.
3. For a fresh installation without `.env`, run `npm run setup` and supply your PostgreSQL administrator credentials interactively. This creates a uniquely named main database and application role, schema, default hosts and local provisioning credentials. Do not copy `.env.example` before this fresh setup: an existing `.env` is treated as an already configured database. Existing installations can retain their configuration and run `npm run db:up` after backing up. Setup does not create the separate test database.

4. For automated tests, create the dedicated test role and database using `psql -U postgres` (one statement at a time):

```sql
CREATE ROLE rss_test LOGIN PASSWORD 'REPLACE_TEST_PASSWORD';
CREATE DATABASE rss_download_manager_test OWNER rss_test ENCODING 'UTF8';
REVOKE CONNECT ON DATABASE rss_download_manager_test FROM PUBLIC;
```

Create `.env.test` with PGHOST, PGPORT, PGDATABASE=rss_download_manager_test, PGUSER=rss_test and PGPASSWORD. Then run:

```cmd
npm run db:check
npm run db:test:check
npm run db:test:up
```

Keep staging and final directories on the same filesystem for hardlink promotion. Do not change registered roots while jobs are active. No legacy JSON data import is required.

## Configure websites and hosts

The following examples use fictional domains and IDs. Substitute your own authorized feeds and IDs returned by the CLI.

```cmd
npm run manage -- add-website example "Example Website" example.com
npm run manage -- websites
npm run manage -- add-feed 1 news https://example.com/rss 60
npm run manage -- feeds
npm run manage -- hosts
npm run manage -- refresh-hosts
```

Fresh setup registers seven supported hosts, with Cloudfam enabled for automatic downloads at priority 1. Other hosts are manual-only. Existing catalogs are preserved. Use `npm run manage -- hosts` and select a host to toggle automatic downloads (A) or change priority (P). Only Cloudfam supports automatic downloading. Lower priority numbers are preferred. For direct commands, use `enable-auto-host ID`, `disable-auto-host ID` and `host-priority ID PRIORITY` with the management command prefix. `add-host` creates a manual-only host. Authenticate before starting automatic downloads. The existing `db:seed` command can also populate the catalog from local seed configuration; consult the actual `scripts/seed-database.js` for its format. Never commit real seed URLs or credentials. Feed polling intervals are seconds, distinct from the scheduler polling interval in `.env`.

For interactive setup, run `npm run manage -- add-feed` or `npm run manage -- add-website` without arguments.

Other catalog commands (prefix each with `npm run manage --`): `enable-feed ID`, `disable-feed ID`, `enable-host ID`, `disable-host ID`, `add-domain HOST_ID DOMAIN`, `refresh-hosts`. For website domain migration use the existing `db:migrate-domain` workflow with complete feed mappings; do not create a duplicate website merely because its domain changes.

## Cloudfam authentication

Stop all workers and other sessions using the shared browser profile. Run:

```cmd
npm run auth -- cloudfam
```

Optionally supply an original authorized HTTPS Cloudfam file URL as the next argument. Confirm the prompt, enter your own premium key in the visible browser if requested, and press Enter in CMD when finished. Detected downloads are cancelled; authentication success is not independently verified. Subsequent worker sessions reuse `.auth/cloudfam`. Never commit the profile or key. Repeat authentication if it expires. The native downloader supports Range-based resume when identity checks succeed.

## Download reliability

Redirected HTTP 404 responses are recognized as missing files. Ambiguous browser timeouts retain bounded job retries without incrementing the provider circuit breaker. Other eligible jobs can continue. Confirmed network/server failures and rate limits still affect provider protection. Multipart jobs may still be delayed by a failing file.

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

Run `npm run manage -- manual-queue` in a separate terminal while `npm run all` is running. The queue displays pending posts, excluding actively downloading posts, with database pagination and oldest-first ordering. Use arrow keys and Enter, or numbered selection. N/P change pages, G jumps to a page, / searches, F filters, L selects 10/20/50 rows, R refreshes and Q quits.

In post details, choose a numbered link to open it, O to open the original post, H to open available links from a host, C to create/open the normal download folder, M to confirm completion, U to release a reservation, N/P to navigate within the current page and B to return. Opening download links or creating a folder reserves the post persistently; viewing details or opening the original post does not. Reservations have no expiry. Use the reserved filter to find them again. If browser opening fails, release the reservation manually if appropriate.

Paste manually downloaded files into the created folder if desired. Confirm only after downloading the entire post. No file registration or folder is required for completion:

```cmd
npm run manage -- complete-manual example_149842 confirm
```

Completion cancels unfinished jobs, clears the reservation and preserves history. Active automatic jobs and unfinished storage operations can block completion. Completion is a user assertion, not a file integrity check. Optional registration and import commands remain available; see COMMANDS.md. Deleting a downloaded file does not reset completion. Use explicit redownload if needed.

## Profiles and settings

```cmd
npm run profile -- list
npm run profile -- create testing --copy-config main
npm run profile -- use testing
npm run profile -- info testing
npm run config -- show
npm run config -- set download-mode automatic
npm run config -- set download-delay 60
```

Profiles require one-time setup provisioning. Stop services and management sessions before switching or changing settings. New profiles receive unique database names. A copied catalog does not copy post history; profiles created without a copied catalog receive default hosts. Profiles have separate databases and download/staging paths; the Cloudfam browser profile is shared, so do not run simultaneous workers across profiles. Combined startup writes monitor output to `logs/<profile>/rss-monitor.log` and leaves worker prompts in the terminal.

Worker modes: manual (Enter before/after files, A enables automatic for this session, Q stops), delayed (waits configured seconds), automatic (no prompts). The disk buffer is set directly in the active `.env` using `WORKER_DISK_BUFFER_GIB` (integer 0–1024). Code default is 5 GiB; the supplied example sets 15 GiB. The worker checks remaining bytes plus buffer before writing, and accounts for recovery copies. Insufficient space schedules a retry after 60 seconds; other eligible jobs may proceed. This is not a guarantee against concurrent disk consumption. Cross-drive promotion is unsupported.

Staging cleanup defaults to automatic; use `npm run config -- set staging-cleanup manual` to disable automatic cleanup. Stop services before `npm run manage -- cleanup-staging` (preview) or `npm run manage -- cleanup-staging confirm`. Verified committed staging copies and recognized empty staging directories are eligible; unresolved partial data is retained.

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

This is a beta, not a stable release. Earlier user-reported tests passed for core downloads, resume, manual confirmation, chronological claiming and disk-space calculations. The user reported passing targeted and full regression tests for beta.3. Live verification of the new setup, authentication and circuit behavior remains outstanding, as do live reservation races and active-download shutdown. The npm audit reported nine known vulnerabilities (eight high, one moderate) in the Cheerio dependency tree; remediation is deferred. Avoid untrusted feeds and review these issues before public deployment. Physical file organization, collection suggestions, archive creation/passwords, BLAKE3, Telegram/cloud uploads, dashboard and cloud deployment are deferred. Do not use `npm run release`: its legacy archive allowlist omits migrations and scripts. Use a Git tag and GitHub source archive instead. See COMMANDS.md for the full command inventory.
