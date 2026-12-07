# RSS Download Manager

**Version:** 1.0.0  
**Platform:** Windows  
**Runtime:** Node.js 26+  
**Language:** JavaScript (CommonJS)

## 1. Overview

RSS Download Manager is a lightweight command-line application for continuously monitoring multiple RSS feeds, extracting download links, organizing posts and maintaining permanent download history.

The application uses manual downloading in version 1.0.0. It discovers posts, organizes their links and creates download folders. The user downloads the files and confirms completion through the command-line interface.

No database server, web server or browser automation is required.

## 2. Features

- Monitor multiple RSS feeds.
- Capture existing posts during startup.
- Discover new posts at configurable intervals.
- Prevent duplicate posts across feeds and application restarts.
- Preserve posts that disappear from RSS feeds.
- Extract and group download links by hosting provider.
- Prioritize a preferred download host.
- Preserve unknown external links.
- Support posts containing multiple download parts.
- Process pending posts from oldest to newest.
- Generate Windows-compatible download folders.
- Verify download folders before marking posts completed.
- Skip posts temporarily.
- Permanently ignore unwanted posts.
- Reactivate dead-link posts when new supported links appear.
- Maintain permanent JSON-based download history.
- Prevent simultaneous application instances.
- Provide timestamped backups with SHA-256 verification.
- Support safe download history restoration.
- Maintain application logs.
- Handle graceful shutdown.

## 3. Requirements

- Windows 10 or later.
- Node.js 26 or later.
- npm.
- Internet connection.
- Sufficient storage for downloaded files.

Check your installed versions:

```cmd
node --version
npm --version
```

## 4. Installation

Open a terminal inside the project directory.

Install dependencies:

```cmd
npm ci
```

Create a configuration file if one does not already exist:

```cmd
if not exist config.json copy config.example.json config.json
```

Edit the configuration:

```cmd
code config.json
```

Replace the example RSS URLs with your actual RSS feed URLs.

Validate the configuration:

```cmd
npm run check
```

Start the application:

```cmd
npm start
```

The application initializes its storage and runtime directories as needed.

## 5. Configuration

The application reads its settings from `config.json`.

Example:

```json
{
    "rssFeeds": [
        "https://example.com/feed1.xml",
        "https://example.com/feed2.xml"
    ],
    "preferredHost": "cloudfam",
    "supportedHosts": {
        "cloudfam": ["cloudfam.io"],
        "upfiles": ["upfiles.com"],
        "krakenfiles": ["krakenfiles.com"],
        "torupload": ["d.torupload.com"],
        "thedatingguide": ["thedatingguide.site"],
        "myupload": ["myupload.us"],
        "flash-files": ["flash-files.com"]
    },
    "checkIntervalMinutes": 5,
    "downloadDirectory": "./downloads",
    "processingOrder": "oldest",
    "emptyQueueBehavior": "wait",
    "skippedPostsBehavior": "skip-session"
}
```

### Configuration properties

| Property | Description |
|---|---|
| rssFeeds | RSS feed URLs to monitor |
| preferredHost | Hosting provider displayed first |
| supportedHosts | Mapping of hosting providers to supported domains |
| checkIntervalMinutes | Waiting interval between RSS checks |
| downloadDirectory | Directory used for downloaded files |
| processingOrder | Pending post processing order |
| emptyQueueBehavior | Behavior when no eligible posts remain |
| skippedPostsBehavior | Behavior of temporarily skipped posts |

### Adding RSS feeds

Add additional URLs to the rssFeeds array.

```json
"rssFeeds": [
    "https://example.com/feed1.xml",
    "https://example.com/feed2.xml",
    "https://example.com/feed3.xml"
]
```

Duplicate feed URLs are rejected.

An empty array is permitted when you want to process existing stored posts without monitoring external feeds.

### Changing the preferred host

```json
"preferredHost": "upfiles"
```

The preferred host must exist in supportedHosts.

Changing the preferred host changes the display priority. It does not remove alternative download links.

### Adding supported domains

A hosting provider can have multiple domains.

```json
"supportedHosts": {
    "cloudfam": [
        "cloudfam.io",
        "cloudfam.com"
    ],
    "upfiles": [
        "upfiles.com",
        "upfilesgo.com"
    ]
}
```

Domains must not contain protocols, URL paths, ports or wildcard characters.

Subdomains are recognized automatically.

### Changing the download directory

Relative path:

```json
"downloadDirectory": "./downloads"
```

Absolute Windows path:

```json
"downloadDirectory": "F:\\RSS Downloads"
```

JSON requires backslashes to be escaped.

Stop and restart the application after modifying its configuration.

## 6. Application workflow

1. Load and validate configuration.
2. Acquire the application lock.
3. Initialize storage and logging.
4. Perform the initial RSS scan.
5. Extract post information and download links.
6. Merge discovered posts with existing history.
7. Select the oldest eligible pending post.
8. Create its download folder.
9. Display post information and download links.
10. Wait for the user's command.
11. Update post status when necessary.
12. Continue processing the queue.

RSS monitoring continues asynchronously while the user processes posts.

When no eligible posts remain, the queue waits for new posts.

## 7. Interactive commands

| Command | Description |
|---|---|
| D | Mark the current post as downloaded |
| A | Mark the post as previously downloaded |
| S | Skip the post for the current session |
| I | Permanently ignore the post |
| L | Display unknown external links |
| F | Open the download folder in Windows Explorer |
| Q | Quit the application |

Commands are case-insensitive.

### D — Downloaded

Use this command after downloading files into the assigned folder.

The application checks for:

- Existing download directory.
- At least one completed file.
- Empty files.
- Incomplete download extensions.
- Unsafe filesystem entries.
- Filesystem inspection errors.

The application requests confirmation and rechecks the folder before marking the post completed.

This verifies basic folder readiness, not the integrity or completeness of every expected download part.

### A — Already downloaded

Use this when you downloaded the post previously.

The application records the post as completed without requiring files in the assigned download folder.

### S — Skip

Temporarily skip the current post.

The post remains pending in permanent storage and becomes eligible again after restarting the application.

### I — Ignore

Permanently ignore the current post.

Available reasons:

- Dead links.
- Not interested.
- Other.

Posts ignored because of dead links can become pending again when a new supported download URL is discovered.

Other ignore reasons require manual restoration.

### L — Show unknown links

Display external links that do not match any configured hosting provider.

Unknown links are preserved rather than discarded.

### F — Open folder

Open the assigned download directory in Windows Explorer.

### Q — Quit

Stop the download queue and RSS monitoring, close the command-line interface and release the application lock.

Ctrl+C can also be used to stop the application, including when the queue is empty.

## 8. Post identification

Posts are identified using the full website hostname and numeric post ID.

Example URL:

```text
https://example.com/topic/398721-sample-post/
```

Unique identifier:

```text
example.com_398721
```

Example download folder:

```text
example_398721-sample-post
```

The unique identifier prevents duplicate processing when the same post appears in multiple RSS feeds.

Folder names are sanitized for Windows compatibility. Existing assigned folder names are preserved, and naming collisions are handled separately.

## 9. Post statuses

| Status | Meaning |
|---|---|
| pending | Waiting to be processed |
| completed | Previously or currently downloaded |
| ignored | Excluded from normal processing |

Skipping a post does not create a permanent skipped status.

### Completion methods

| Method | Meaning |
|---|---|
| manual | Completed using the D command |
| previous | Completed using the A command |
| external | Completed using the management tool |

Completed posts remain in storage even if their downloaded files are moved or deleted.

Do not delete posts.json unless you intentionally want to reset your entire download history.

## 10. Management commands

Stop the main application before using the management tool.

Display help:

```cmd
npm run manage
```

Display statistics:

```cmd
npm run stats
```

List pending posts:

```cmd
npm run pending
```

List completed posts:

```cmd
npm run completed
```

List ignored posts:

```cmd
npm run ignored
```

List all posts:

```cmd
node manage.js list all
```

Search posts:

```cmd
node manage.js search "sample"
```

Display information about a post:

```cmd
node manage.js info "example.com_398721"
```

Register a previously downloaded post:

```cmd
node manage.js complete "https://example.com/topic/398721-sample-post/"
```

Restore a completed or ignored post to pending:

```cmd
node manage.js restore "example.com_398721"
```

Ignore a post:

```cmd
node manage.js ignore "example.com_398721"
```

Follow the management tool's prompts where required. Use its help command for the exact arguments supported by the installed version.

The complete command can register a previously downloaded post even if it has not yet appeared in an RSS feed.

Management operations modify stored post information. They do not delete downloaded files.

## 11. Backup and recovery

Stop the main application before running backup commands.

### Create a backup

```cmd
npm run backup
```

Each snapshot contains:

- posts.json
- config.json
- manifest.json

Snapshots are stored inside:

```text
backups/snapshots/
```

Each manifest contains file sizes and SHA-256 checksums.

### List backups

```cmd
npm run backup:list
```

### Verify a backup

```cmd
npm run backup:verify -- "BACKUP-NAME"
```

Replace BACKUP-NAME with the actual snapshot directory name.

### Restore download history

```cmd
npm run restore -- "BACKUP-NAME"
```

Type RESTORE when prompted.

The restoration process:

1. Verifies the selected backup.
2. Preserves the current files in a pre-restore directory.
3. Writes the verified history to a temporary file.
4. Replaces posts.json using the storage retry mechanism.

The restore command does not automatically replace config.json.

Restoring an older snapshot can remove newer records from active history. The previous history is preserved in the pre-restore directory.

### Recommended backup schedule

- Daily during active use.
- Before modifying application code.
- Before major configuration changes.
- Before restoring older history.
- Weekly copy to an independent storage device.

Local backups do not protect against failure of the entire storage drive.

Downloaded media must be backed up separately.

## 12. Project structure

```text
rss-download-manager/
|
|-- index.js
|-- manage.js
|-- backup.js
|-- check-config.js
|-- config.json
|-- config.example.json
|-- posts.json
|-- package.json
|-- package-lock.json
|-- README.md
|-- .gitignore
|
|-- src/
|   |-- rss.js
|   |-- post.js
|   |-- links.js
|   |-- storage.js
|   |-- display.js
|   |-- merge.js
|   |-- feedProcessor.js
|   |-- monitor.js
|   |-- folders.js
|   |-- cli.js
|   |-- commands.js
|   |-- queue.js
|   |-- logger.js
|   |-- postManager.js
|   |-- lock.js
|   |-- configValidator.js
|   |-- backupManager.js
|
|-- tests/
|-- downloads/
|-- logs/
|-- backups/
|-- node_modules/
```

## 13. Module responsibilities

| Module | Responsibility |
|---|---|
| index.js | Application startup and shutdown |
| manage.js | Post management command-line interface |
| backup.js | Backup and recovery command-line interface |
| check-config.js | Standalone configuration validation |
| rss.js | RSS fetching and XML parsing |
| post.js | Post metadata extraction and identification |
| links.js | Link extraction, classification and grouping |
| storage.js | Persistent JSON storage and rename retries |
| display.js | Terminal output |
| merge.js | Duplicate prevention and post updates |
| feedProcessor.js | Individual and multiple feed processing |
| monitor.js | Continuous RSS monitoring |
| folders.js | Download folder naming, creation and inspection |
| cli.js | Interactive user input |
| commands.js | Interactive command handling |
| queue.js | Pending post selection and processing |
| logger.js | Application logging |
| postManager.js | Stored post management |
| lock.js | Single-instance protection |
| configValidator.js | Configuration validation |
| backupManager.js | Snapshot creation, verification and restoration |

## 14. Automated testing

Run all tests:

```cmd
npm test
```

Run integration tests:

```cmd
npm run test:integration
```

Run storage tests:

```cmd
npm run test:storage
```

Run configuration tests:

```cmd
npm run test:config
```

Run backup tests:

```cmd
node --test tests/backup.test.js
```

Latest verified regression result:

```text
Tests:     564
Passed:    564
Failed:      0
Cancelled:   0
Skipped:     0
```

Tests are executed sequentially to reduce Windows filesystem contention.

## 15. Troubleshooting

### Invalid configuration

Run:

```cmd
npm run check
```

Correct all reported configuration errors before restarting.

### Application is locked

Another application instance or management operation may be running.

Stop the other instance normally.

If the application was forcibly terminated, a stale app.lock file may remain.

Inspect it:

```cmd
type app.lock
```

Check the recorded process ID using:

```cmd
tasklist /FI "PID eq YOUR_PID"
```

Replace YOUR_PID with the actual recorded process ID.

Only after confirming that no application instance is running, remove the stale lock:

```cmd
del app.lock
```

Never remove the lock while an application instance is active.

### Download folder is not ready

Check for:

- Empty folders.
- Zero-byte files.
- Incomplete downloads.
- Symbolic links or unsafe entries.
- Permission errors.

Wait until all expected files have finished downloading before confirming completion.

### RSS feed fails

Check the internet connection, RSS URL and application logs.

A failed feed does not automatically mean that previously discovered posts are lost.

### Unknown download host

Use the L command to inspect unknown links.

Add the appropriate domain to supportedHosts if necessary, validate the configuration and restart the application.

### Corrupted posts.json

Do not immediately delete or overwrite the file.

Stop the application, preserve the damaged file, verify an existing backup and restore the verified history.

### Temporary storage files

If posts.json.tmp or posts.json.restore.tmp remains after an error, preserve and inspect it before retrying.

It may contain newer or recoverable data.

### Windows filesystem errors

The application retries certain temporary rename errors, including EPERM, EBUSY and EACCES.

Persistent errors require checking permissions, available storage, antivirus interference and other processes accessing the files.

### Application logs

Logs are stored at:

```text
logs/rss.log
```

Inspect this file when troubleshooting RSS requests, monitoring failures or other application errors.

## 16. Privacy and security

The following files should remain private:

- config.json
- posts.json
- Backup snapshots.
- Application logs.
- Downloaded files.
- Credentials and environment files.

The project includes Git exclusion rules for these files and directories.

Do not commit private information to public repositories.

The application is intended for downloading and organizing content that the user owns or is authorized to access.

## 17. Known limitations

- Downloading is manual in version 1.0.0.
- CAPTCHA and hosting-provider verification are handled by the user.
- RSS feeds expose only a limited number of recent posts.
- Posts may be missed if the application is offline or more posts appear between checks than a feed retains.
- Post identification currently expects supported numeric topic URLs.
- Atom feeds are not supported.
- Download links are extracted from absolute HTTP/HTTPS anchor URLs.
- The application does not verify the actual content of downloaded files.
- Folder readiness checks cannot guarantee that every expected multipart file was downloaded.
- Storage uses JSON files rather than a database.
- Very large post histories may increase memory usage and storage operation time.
- Multiple simultaneous application instances are not supported.
- Backup snapshots are not encrypted.
- Automatic backup scheduling and retention are not implemented.
- Checksums detect accidental backup corruption but do not authenticate backups.
- Filesystem checks and temporary-file replacement do not guarantee protection against every filesystem race or sudden power loss.
- Changing supported hosts does not automatically reactivate every previously ignored post.

## 18. Future development

Potential future improvements:

- Authorized premium-host automatic downloading.
- Manual fallback when the preferred host is unavailable.
- Download progress reporting.
- Download retry management.
- Multipart download completeness verification.
- Automatic file renaming.
- RAR5 archive creation.
- Password-protected archives.
- BLAKE3 checksum generation.
- Telegram upload integration.
- Automatic backup scheduling.
- Backup retention policies.
- Database migration if JSON storage becomes insufficient.
- Optional graphical user interface.

These features are not part of version 1.0.0.

## 19. Release status

Version 1.0.0 — Stable initial release.

Release date: December 2, 2026.

Automated regression testing: 564 tests passed.

The application supports continuous RSS monitoring, manual download management, permanent post history, post management, backup verification and recovery.

Automatic downloading and additional automation features are reserved for future releases.

## 20. Quick reference

```cmd
npm start
npm run check
npm run stats
npm run pending
npm run completed
npm run ignored
npm run manage
npm run backup
npm run backup:list
npm test
```

Always preserve your configuration, download history and verified backups before making major application changes.


## 21. to reset the application data

```
if exist posts.json ren posts.json posts-reset-backup.json
if exist data\manifests ren data\manifests manifests-backup
if exist data\transactions ren data\transactions transactions-backup
if exist downloads-staging ren downloads-staging downloads-staging-backup
if exist downloads ren downloads downloads-backup

```


## to refer for new version
```
Command	Purpose
npm start	Start RSS monitoring
npm run worker	Start automatic downloading
npm run stats	Overall statistics
npm run pending	Pending posts
npm run completed	Completed posts
npm run failed	Failed downloads
npm run no-host	Posts without preferred links
npm run manage -- topic 149842	Search post
npm run manage -- help	Management commands
npm run backup	Database backup
npm test	Run regression tests
```