# RSS Download Manager v2.0.0 — Beginner's Guide

This guide covers first-time installation, RSS monitoring, automatic and manual downloads, and everyday management on Windows. Only download files you own or are authorized to download.

## 1. What does the application do?

RSS feeds → RSS monitor → PostgreSQL database → Download worker → Local storage.

The monitor discovers posts, extracts links and prevents duplicate records. The worker processes eligible download jobs. Automatic downloading currently supports Cloudfam; other supported hosts can be managed manually.

## 2. Install required software

- [Node.js](https://nodejs.org/) 26 or later (includes npm).
- [Git](https://git-scm.com/).
- [PostgreSQL](https://www.postgresql.org/download/), including `psql`, `pg_dump` and `pg_restore` on PATH.

Remember your PostgreSQL administrator password. Open Windows CMD and verify installation:

```cmd
node -v
npm -v
git --version
psql --version
```

## 3. Download and install the application

```cmd
git clone https://github.com/jstmee/rss-download-manager.git
cd rss-download-manager
git checkout v2.0.0
npm ci
npx playwright install chromium
```

The release tag must already be published. If the repository is private, you need access. Run subsequent commands from the project directory.

## 4. First-time setup

```cmd
npm run setup
npm run db:check
```

Follow the interactive setup prompts and supply your PostgreSQL administrator credentials when requested. Setup creates the database, application role, schema and default hosts. Do not manually create or copy an `.env` file before fresh setup.

## 5. Add a website

```cmd
npm run manage -- add-website
```

Follow the prompts, or use the following fictional example:

```cmd
npm run manage -- add-website example "Example Website" example.com
npm run manage -- websites
```

`example` is the unique website code, `Example Website` is its display name, and `example.com` is its domain.

## 6. Add an RSS feed

```cmd
npm run manage -- add-feed
```

Alternatively:

```cmd
npm run manage -- add-feed 1 news https://example.com/rss 300
npm run manage -- feeds
```

Replace `1` with the actual website database ID, `news` with a feed code, and the example URL with your authorized RSS feed. The polling interval is in seconds: 300 means five minutes.

## 7. Configure automatic downloading

### Authenticate Cloudfam

Stop workers and other sessions using the shared browser profile first.

```cmd
npm run auth -- cloudfam
```

Follow the browser and terminal prompts, using your own valid premium credentials. The browser session is saved for subsequent downloads. Authentication success is not independently verified by the command. Never share or commit your credentials or browser profile.

### Choose a download mode

Stop services before changing settings.

| Mode | Behaviour |
|---|---|
| Manual | Worker requires interaction before and after files |
| Delayed | Worker waits for the configured duration |
| Automatic | Eligible downloads proceed without confirmation prompts |

Choose one mode:

```cmd
npm run config -- set download-mode manual
```

Or:

```cmd
npm run config -- set download-mode delayed
npm run config -- set download-delay 60
```

Or, for unattended downloads:

```cmd
npm run config -- set download-mode automatic
```

View settings and hosts:

```cmd
npm run config -- show
npm run manage -- hosts
```

Fresh setup enables Cloudfam for automatic downloads. Keep staging and final download directories on the same filesystem. Do not change registered roots while jobs are active.

## 8. Start and stop the application

The simplest way to start both services:

```cmd
npm run all
```

Alternatively, run them in separate CMD windows:

**Terminal 1 — RSS monitor:**

```cmd
npm start
```

**Terminal 2 — Download worker:**

```cmd
npm run worker
```

Do not start duplicate service instances. Press Ctrl+C to stop and allow shutdown to finish before closing CMD.

## 9. Manage downloads

Open another CMD window in the project directory.

```cmd
npm run manage -- stats
npm run manage -- pending
npm run manage -- completed
npm run manage -- failed
npm run manage -- ignored
```

These commands show statistics or the corresponding post/job lists. Interactive screens display the active profile.

| Key | Common action |
|---|---|
| Up / Down | Select a post |
| Enter | Open details |
| N / P | Next / previous page |
| / | Search |
| R | Refresh |
| Q | Quit screen |

Available controls differ between screens; follow the on-screen key legend.

## 10. Download files manually

```cmd
npm run manage -- manual-queue
```

Select a post and open its details.

| Key | Action |
|---|---|
| O | Open original post |
| H | Open available links from a host |
| C | Create or open download folder |
| M | Mark post as manually completed |
| U | Release manual reservation |
| B | Return to list |

Download files in your browser and confirm completion only after the entire post has been downloaded. Opening download links or creating a folder persistently reserves the post. Reservations do not expire; release one if you abandon the download.

Manual completion is a user assertion, not an automatic file-integrity check. No file registration is required.

## 11. Handle failed downloads

```cmd
npm run manage -- failed
```

Retry an eligible failed post (replace the example code):

```cmd
npm run manage -- retry example_149842
```

Preview bulk retry, then confirm only if appropriate:

```cmd
npm run manage -- retry-failed
npm run manage -- retry-failed confirm
```

| Error | What to do |
|---|---|
| FILE_GONE / FILE_NOT_FOUND | Verify availability and check alternative links |
| BROWSER_TIMEOUT | Check authentication and host availability |
| Disk full | Free storage space while preserving partial files |
| Circuit open | Wait for provider recovery |
| Interrupted | Restart worker to allow recovery |

Permanent failures are not automatically retried. Do not repeatedly bypass provider cooldowns.

## 12. Search for a post

```cmd
npm run manage -- search "Example title"
npm run manage -- topic 149842
npm run manage -- topic example_149842
npm run manage -- progress example_149842
npm run manage -- attempts example_149842
```

The `topic` command accepts an external topic number or website-specific post code. Replace all example identifiers with actual records.

## 13. Multiple profiles (optional)

Profiles have separate databases, download history and storage paths. Beginners can use the default `main` profile.

```cmd
npm run profile -- list
npm run profile -- create testing --copy-config main
npm run profile -- use testing
npm run profile -- current
npm run profile -- use main
```

Stop services and management sessions before switching profiles. A copied catalog does not copy post history. Cloudfam browser authentication is shared, so do not run simultaneous workers across profiles.

## 14. Back up your data

```cmd
npm run backup
npm run backup:list
```

To create a backup and prune older verified backups according to configured retention:

```cmd
npm run db:backup:daily
```

Database backups contain application records and download history, not downloaded files, credentials or the browser profile. Keep separate protected copies as appropriate. Backup scheduling is not installed automatically.

## 15. Daily usage routine

- [ ] Open CMD in the project directory.
- [ ] Start the application with `npm run all`.
- [ ] Allow RSS monitoring and downloads to run.
- [ ] Check failed or pending posts when necessary.
- [ ] Back up the database periodically.
- [ ] Stop with Ctrl+C when finished.

You do not need to repeat installation or website setup every day.

## 16. Basic command cheat sheet

| Command | Purpose |
|---|---|
| `npm run setup` | First-time setup |
| `npm run all` | Start everything |
| `npm start` | Start RSS monitor |
| `npm run worker` | Start download worker |
| `npm run auth -- cloudfam` | Authenticate Cloudfam |
| `npm run manage -- add-website` | Add website |
| `npm run manage -- add-feed` | Add RSS feed |
| `npm run manage -- stats` | View statistics |
| `npm run manage -- pending` | Pending posts |
| `npm run manage -- completed` | Completed posts |
| `npm run manage -- failed` | Failed downloads |
| `npm run manage -- ignored` | Ignored posts |
| `npm run manage -- manual-queue` | Manual downloads |
| `npm run manage -- feeds` | Manage RSS feeds |
| `npm run manage -- hosts` | Manage download hosts |
| `npm run config -- show` | View settings |
| `npm run profile -- list` | View profiles |
| `npm run backup` | Create backup |
| `npm run manage -- help` | Command help |

## Further reading and safety

See [README.md](README.md) for full installation, configuration and troubleshooting details, and [COMMANDS.md](COMMANDS.md) for advanced commands. Review known limitations in [CHANGELOG.md](CHANGELOG.md).

Previously documented dependency security issues may remain unresolved. Keep the application for local use, avoid untrusted feeds, and do not expose PostgreSQL publicly. Never commit real feed URLs, passwords, premium keys or browser profiles. Do not use the legacy `npm run release` packaging command for this PostgreSQL version.

This guide is based on the supplied project documentation; the latest source and fresh installation have not been independently verified.
