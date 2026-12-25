# Changelog

All notable changes to RSS Download Manager will be documented in this file.

## [2.0.0-beta.3] — prerelease

### Added and changed

- Unique database and application role names for fresh installations; unique database names for new profiles.
- Default host registration for fresh databases and profiles without copied catalogs.
- Automatic host toggles and provider priority controls in the management UI and CLI.
- Dedicated `npm run auth -- cloudfam` command using the persistent browser profile.
- Folder naming no longer requires legacy `config.json`.
- Redirected Cloudfam HTTP 404 detection.
- Cleanup of recognized empty staging directories while preserving partial data.
- Ambiguous browser timeouts no longer increment the provider circuit breaker; bounded job retries remain.

### Verification and limitations

- User reported all targeted and full regression tests passed on Windows.
- Fresh beta.3 installation and live authentication/circuit behavior still require verification.
- Dedicated stream-only detection is out of scope; ambiguous pages retain timeout handling.
- Nine known npm audit vulnerabilities (eight high, one moderate) in the Cheerio dependency tree remain unresolved. Remediation is deferred.
- No new dependencies or schema migrations in these batches.

## [2.0.0-beta.2] — prerelease

- Unified interactive terminal UI for management, catalog, collections and settings.
- Readable worker progress and RSS feed overview.

## [2.0.0-beta.1] — prerelease

- PostgreSQL schema, independent RSS monitor and worker, transactional claims and leases, duplicate prevention and domain history.
- Cloudfam premium resolution, native resumable downloads, multipart handling, staging/promotion journals, retries and provider circuit breaker.
- Profile provisioning and configuration, database backup/restore, collections and readable topic inspection.
- Manual queue with pagination, filtering, browser opening, folder creation, persistent reservations and confirmation without file registration.
- Intentional whole-post and selected-link redownload; proactive disk-space buffer and verified staging cleanup.
- Manual/delayed/automatic verification modes and combined startup with separate monitor logs.

Beta limitations: live concurrency and simultaneous reservation races, final regression on this snapshot, active shutdown and fresh-install/profile restore checks remain outstanding. No legacy data migration, automatic archive extraction, Telegram/cloud upload or dashboard is required for this release. Legacy release packaging is not suitable for the PostgreSQL application.

## [1.0.0] - 2026-12-02

### Added

- Multiple RSS feed monitoring.
- Initial RSS feed scanning.
- Continuous configurable polling.
- RSS XML validation.
- Post metadata extraction.
- Supported and unknown link classification.
- Preferred download host prioritization.
- Multipart link grouping.
- Permanent JSON-based post storage.
- Duplicate prevention across feeds and restarts.
- Oldest-first manual download queue.
- Windows-compatible download folder generation.
- Folder collision prevention.
- Download folder inspection.
- Interactive download management commands.
- Temporary session-based skipping.
- Permanent post ignoring with reasons.
- Dead-link post reactivation.
- Standalone post management CLI.
- Application logging.
- Single-instance application locking.
- Graceful shutdown.
- Windows filesystem rename retries.
- Configuration validation.
- Timestamped backup snapshots.
- SHA-256 backup integrity verification.
- Safe download history restoration.
- Pre-restore data preservation.
- Automated unit and integration testing.
- Application documentation.

### Testing

- 564 automated tests passed in the latest verified regression run.
- Manual acceptance testing performed on Windows.

### Known limitations

- Downloads are performed manually.
- HTML entities may remain encoded in displayed post titles.
- Automatic backup scheduling is not implemented.
- Downloaded file content and multipart completeness are not fully verified.
- RSS feed retention limits may cause posts to be missed during extended downtime.
- Storage uses JSON rather than a database.

### Future development

Automatic downloading, archive creation, BLAKE3 checksums and Telegram integration are reserved for future versions.