# Changelog

All notable changes to RSS Download Manager will be documented in this file.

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