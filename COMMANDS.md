# Command reference — v2.0.0-beta.3

Run from the repository root. Examples use fictional post identifiers. See README.md for setup and safety. Commands that change records should be used only on the intended active profile.

## npm scripts

| Script (`npm run NAME`) | Actual entry point |
|---|---|
| `start` | `node src/rss-monitor/index.js` |
| `test` | `node --test tests/*.test.js` |
| `check` | `node scripts/check-database.js` |
| `manage` | `node src/management/index.js` |
| `backup` | `node scripts/database-backup.js create` |
| `backup:list` | `node scripts/database-backup.js list` |
| `backup:verify` | `node scripts/database-backup.js verify` |
| `restore` | `node scripts/database-backup.js restore` |
| `test:integration` | `node --test --test-concurrency=1 tests/integration.test.js` |
| `test:storage` | `node --test --test-concurrency=1 tests/storage.test.js tests/storage-retry.test.js` |
| `test:config` | `node --test tests/config-validation.test.js` |
| `test:backup` | `node --test --test-concurrency=1 tests/backup.test.js` |
| `release` | `node release.js` |
| `auth` | `node scripts/auth.js` |
| `download` | `node scripts/download-cloudfam.js` |
| `db:check` | `node scripts/check-database.js` |
| `db:migrate` | `node-pg-migrate` |
| `db:up` | `node-pg-migrate up --envPath .env` |
| `db:down` | `node-pg-migrate down --envPath .env` |
| `db:create` | `node-pg-migrate create --migration-file-language cjs` |
| `db:test:check` | `node scripts/check-test-database.js` |
| `db:test:up` | `node-pg-migrate up --envPath .env.test` |
| `db:test:preview` | `node-pg-migrate up --envPath .env.test --dry-run` |
| `test:db` | `node --test --test-concurrency=1 tests/database/*.test.js` |
| `test:db:concurrency` | `node --test --test-concurrency=1 tests/database/concurrency.test.js` |
| `rss:start` | `node src/rss-monitor/index.js` |
| `test:db:rss` | `node --test --test-concurrency=1 tests/database/rss-monitor.test.js` |
| `db:seed` | `node scripts/seed-database.js` |
| `rss:test-server` | `node scripts/test-rss-server.js` |
| `db:migrate-domain` | `node scripts/migrate-domain.js` |
| `worker:start` | `node src/worker/index.js` |
| `worker:stage` | `node src/worker/index.js --stage-one` |
| `worker:promote` | `node src/worker/promotePilot.js` |
| `worker:once` | `node src/worker/index.js --unified-one` |
| `worker:run` | `node src/worker/index.js --unified-loop` |
| `worker` | `node src/worker/index.js --unified-loop` |
| `all` | `node scripts/start-all.js` |
| `test:all` | `npm test && npm run test:db` |
| `legacy:start` | `node index.js` |
| `legacy:check` | `node check-config.js` |
| `db:backup` | `node scripts/database-backup.js create` |
| `db:backup:list` | `node scripts/database-backup.js list` |
| `db:backup:verify` | `node scripts/database-backup.js verify` |
| `db:backup:restore` | `node scripts/database-backup.js restore` |
| `db:backup:prune` | `node scripts/database-backup.js prune` |
| `db:backup:daily` | `node scripts/database-backup.js daily` |
| `profile` | `node scripts/profile.js` |
| `setup` | `node scripts/setup.js` |
| `config` | `node scripts/config.js` |

Legacy scripts (`legacy:*`, `release`, legacy test helpers) are retained; do not use `release` to package the PostgreSQL beta. `db:down` is a schema rollback, not a backup restore.

## Daily management

Use `npm run manage -- help` for the terminal command reference. Interactive screens show the active profile.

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


## Additional management commands

Prefix with `npm run manage --`.

| Command | Purpose |
|---|---|
| `manual-queue` | Interactive pending list; see README for keys |
| `complete-manual POST confirm` | Confirm entire post without file registration |
| `storage` | List registered storage |
| `register-file POST STORAGE_ID RELATIVE_PATH` | Optional file registration |
| `register-folder POST STORAGE_ID RELATIVE_PATH` | Optional recursive registration |
| `import-file POST` | Interactive import (optional) |
| `import-file POST FILE_ID STORAGE_ID RELATIVE_PATH [confirm]` | Optional file import |
| `cleanup-staging [confirm]` | Preview/apply verified cleanup and recognized empty staging directory cleanup; stop services |
| `redownload POST [PROVIDER] [confirm]` | Preview/queue a new download of a completed post |
| `redownload POST [PROVIDER] --files LINK_ID[,LINK_ID] [confirm]` | Selected previously completed links, not file IDs |
| `transfers POST` | Optional external transfer history |
| `mark-transferred POST FILE_ID DESTINATION [REFERENCE] [confirm]` | Optional transfer record, not an upload |
| `mark-removed POST LOCATION_ID [confirm]` | Optional removal record, not file deletion |
| `websites`, `feeds`, `hosts` | Catalog lists |
| `add-website` | Interactive website setup |
| `add-website CODE NAME DOMAIN` | Explicit website setup |
| `add-feed` | Interactive feed setup |
| `add-feed WEBSITE_ID CODE URL [SECONDS]` | Explicit feed setup |
| `enable-feed ID`, `disable-feed ID` | Toggle polling |
| `add-host CODE NAME` | Add manual-only host |
| `add-domain HOST_ID DOMAIN` | Map domain |
| `enable-host ID`, `disable-host ID` | Toggle host |
| `enable-auto-host ID`, `disable-auto-host ID` | Toggle automatic downloads (Cloudfam only) |
| `host-priority ID PRIORITY` | Set provider priority (lower is preferred) |
| `refresh-hosts` | Refresh mappings and eligibility |

Optional import and transfer commands are retained in source but not required in the normal workflow. No automatic external upload is implemented. `help` does not enumerate every dispatcher command; this reference includes those additional commands.

## Profile and configuration

`npm run setup` initializes provisioning. Prefix the following with `npm run profile --`: `list`, `current`, `info NAME`, `create NAME [--copy-config SOURCE]`, `use NAME`. Stop services before changes.

Prefix with `npm run config --`: `help`, `show`, `set NAME VALUE`.

| NAME | Values | Code default |
|---|---|---|
| staging-cleanup | automatic, manual | automatic |
| download-mode | manual, delayed, automatic | manual |
| download-delay | 1–3600 seconds | 60 |
| worker-poll-ms | 1000–60000 | 5000 |
| rss-poll-ms | 1000–60000 | 10000 |
| rss-fetch-timeout-ms | 1000–120000 | 30000 |
| rss-concurrency | 1–20 | 3 |
| rss-max-posts | 1–1000 | 20 |

Disk buffer is edited in `.env`, not through `config set`. `npm run db:seed` reads local `database-seed.json`; `npm run db:migrate-domain -- PATH` accepts a domain-change configuration file. Review the example schemas before use. Do not commit actual feed URLs or credentials.

## Cloudfam authentication

Run `npm run auth -- cloudfam` or append an original authorized HTTPS Cloudfam URL. Stop workers and other browser sessions first. Confirm, authenticate in the visible browser, then press Enter. Detected downloads are cancelled; authentication is not independently verified.
