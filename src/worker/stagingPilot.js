const { pruneEmptyStaging } = require('./emptyStaging');
const { activity } = require("../ui/activity");
const { diskBufferBytes, requireDiskSpace } = require('../downloader/diskSpace');
const { reportOutcome } = require('../database/repositories/providerHealth');
const { recoverStagedFile, copyPartialSnapshot } = require('./stagedRecovery');
const { describeDownloadFailure } = require('./downloadFailure');
const pool = require('../database/pool');
const { makeJobFolder, ensureJobFolder } = require('./stagingPaths');
const fs = require('node:fs/promises');
const path = require('node:path');
const { withTransaction } = require('../database/transaction');
const { claimNextDownloadJob, listDownloadFiles, ensureDownloadFile,
    updateFileProgress, startDownloadAttempt, finishDownloadAttempt,
    failDownloadJob } = require('../database/repositories/downloads');
const { listAutomaticLinks, recordLinkFailure } = require('../database/repositories/links');
const { setPartialFileLocation } = require('../database/repositories/storage');
const { startJobHeartbeat } = require('./heartbeat');
const { downloadCloudfam } = require('../downloader/cloudfamDownloader');

async function runStagingPilot({ config, workerId, locations, signal, quietIdle = false, verification }, { download = downloadCloudfam } = {}) {
    const bufferBytes = diskBufferBytes();
    const staging = locations.find(row => row.purpose === 'staging');
    if (locations.length !== 2 || !staging || locations.some(row =>
        !row.enabled || row.availability_status !== 'online' ||
        BigInt(row.available_bytes ?? 0) <= 0n)) {
        throw new Error('Both storage locations must be online with free space.');
    }
    signal.throwIfAborted();
    const job = await claimNextDownloadJob(workerId, { leaseSeconds: config.leaseSeconds });
    if (!job) { if (!quietIdle) console.log('No eligible download job.'); return { status: 'idle' }; }
    const claim = { jobId: job.id, claimToken: job.claim_token };
    const heartbeat = startJobHeartbeat({ ...claim, signal,
        intervalMs: config.heartbeatIntervalMs, leaseSeconds: config.leaseSeconds });
    let staged = 0;
    let activeLink = null;
    try {
        heartbeat.assertOwnership();
        const links = (await listAutomaticLinks(job.post_id)).filter(link => String(link.host_id) === String(job.host_id) && (!job.selected_link_ids || job.selected_link_ids.map(String).includes(String(link.id))));
        if (!links.length || (job.selected_link_ids && links.length !== job.selected_link_ids.length) || links.some(link => link.host_code !== 'cloudfam')) {
            throw Object.assign(new Error('No supported Cloudfam links for this job.'), { code: 'PILOT_UNSUPPORTED_HOST' });
        }
        activity("WORKER", `Claimed job ${job.id}; ${links.length} link(s).`);
        const post = (await pool.query('SELECT p.*, w.code AS website_code, f.code AS feed_code FROM posts p JOIN websites w ON w.id=p.website_id JOIN feeds f ON f.id=p.canonical_feed_id WHERE p.id=$1',[job.post_id])).rows[0];
        const jobFolder = makeJobFolder(post, job.id);
        activity("POST", `${post.custom_title || post.original_title}`);
        activity("POST", `Post URL: ${post.current_url || post.original_url}`);
        for (const [index, link] of links.entries()) {
            heartbeat.assertOwnership();
            const file = await withTransaction(async db => {
                const file = await ensureDownloadFile({ ...claim, postLinkId: link.id }, db);
                return file;
            });
            const recovered = await recoverStagedFile(file, link, staging, { allowPartial: true });
            if (recovered?.completed) continue;
            if (recovered && !recovered.partial) {
                heartbeat.assertOwnership();
                await updateFileProgress({ ...claim, fileId: file.id,
                    downloadedBytes: recovered.size, expectedBytes: recovered.size,
                    fileName: recovered.fileName, etag: recovered.etag });
                staged++;
                console.log(`Reused staged file ${file.id}.`);
                continue;
            }
            activity("FILE", `Download ${index + 1}/${links.length}: ${link.url}`);
            await verification?.pause("Before download", heartbeat.signal);
            heartbeat.assertOwnership();
            const attempt = await startDownloadAttempt({ ...claim, fileId: file.id });
            // Separate directories fence filesystem writes from future claims.
            await ensureJobFolder(staging.root_path, jobFolder, post, job.id);
            const relativeDirectory = `${jobFolder}/${job.claim_token}/file-${file.id}`;
            const directory = path.join(staging.root_path, relativeDirectory);
            await fs.mkdir(directory, { recursive: true });
            if (recovered?.partial) {
                // Recovery copies the old partial into a fenced claim directory.
                await requireDiskSpace(directory, recovered.totalBytes, bufferBytes);
                await copyPartialSnapshot(recovered, directory, heartbeat.signal);
                heartbeat.assertOwnership();
                await setPartialFileLocation({ ...claim, fileId: file.id,
                    storageLocationId: staging.id,
                    relativePath: `${relativeDirectory}/${recovered.fileName}`,
                    previousRelativePath: file.partial_relative_path });
            }
            activeLink = link;
            const result = await download(link.url, directory, {
                signal: heartbeat.signal, retainMetadata: true, diskBufferBytes: bufferBytes,
                expectedFileName: recovered?.fileName,
                onProgress: async progress => {
                    heartbeat.assertOwnership();
                    await withTransaction(async db => {
                        await updateFileProgress({ ...claim, fileId: file.id,
                            downloadedBytes: progress.downloadedBytes,
                            expectedBytes: progress.totalBytes,
                            fileName: progress.fileName, etag: progress.etag }, db);
                        await setPartialFileLocation({ ...claim, fileId: file.id,
                            storageLocationId: staging.id,
                            relativePath: `${relativeDirectory}/${progress.fileName}` }, db);
                    });
                }
            });
            activeLink = null;
            heartbeat.assertOwnership();
            const stat = await fs.lstat(result.filePath);
            if (!stat.isFile() || stat.size !== result.size || stat.size <= 0 ||
                path.resolve(result.filePath) !== path.resolve(directory, result.fileName) ||
                path.basename(result.fileName) !== result.fileName) {
                throw Object.assign(new Error('Invalid staged file.'), { code: 'PILOT_INVALID_FILE' });
            }
            await withTransaction(async db => {
                await updateFileProgress({ ...claim, fileId: file.id,
                    downloadedBytes: result.size, expectedBytes: result.size,
                    fileName: result.fileName, etag: result.etag }, db);
                await setPartialFileLocation({ ...claim, fileId: file.id,
                    storageLocationId: staging.id,
                    relativePath: `${relativeDirectory}/${result.fileName}` }, db);
                await finishDownloadAttempt({ ...claim, attemptId: attempt.id,
                    status: 'succeeded', bytesAfter: result.size }, db);
            });
            staged++;
            activity("FILE", `Downloaded: ${result.fileName} | ${result.size} bytes`, "success");
            activity("FILE", `Staged at: ${result.filePath}`);
            await verification?.pause("After download (staged; final promotion follows)", heartbeat.signal);
            heartbeat.assertOwnership();
        }
        await withTransaction(async db => {
        await failDownloadJob({ ...claim, errorCode: 'PILOT_AWAITING_PROMOTION',
            errorMessage: 'Staging pilot finished; final promotion not implemented.', retryable: false }, db);
        await reportOutcome(db,job,null);
        });
        console.log(`Staged ${staged} file(s). Job held for promotion; post remains pending.`);
        return { status: "staged", jobId: job.id };
    } catch (error) {
        const failure = describeDownloadFailure(error, { interrupted: signal.aborted });
        if (!heartbeat.getError()) {
            await withTransaction(async db => {
                await failDownloadJob({ ...claim, ...failure }, db);
                if (activeLink && ['FILE_GONE', 'FILE_NOT_FOUND'].includes(failure.errorCode)) {
                    await recordLinkFailure(activeLink.id, { ...failure, permanent: true }, db);
                }
                await reportOutcome(db,job,failure);
            });
        }
        if (!heartbeat.getError()) {
            try { await pruneEmptyStaging(staging.root_path, {jobId:job.id, claimToken:job.claim_token}); }
            catch { console.warn('Empty staging cleanup deferred.'); }
        }
        console.error(`Pilot stopped: ${failure.errorCode}: ${failure.errorMessage} (${staged} file(s) recorded).`);
        return { status: "failed", jobId: job.id, code: failure.errorCode };
    } finally {
        await heartbeat.stop();
    }
}
module.exports = { runStagingPilot };
