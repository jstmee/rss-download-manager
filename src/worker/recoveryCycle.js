// Recover database leases before selecting work. Only resume promotion holds
// explicitly produced by successful staging, never arbitrary manual failures.
async function recoverBeforeWork(options, dependencies = {}) {
    const { signal, locations } = options;
    signal.throwIfAborted();
    const recover = dependencies.recover || require('./recovery').recoverInterruptedJobs;
    await recover({ signal });
    signal.throwIfAborted();
    const staging = locations.find(l => l.purpose === 'staging');
    const downloads = locations.find(l => l.purpose === 'downloads');
    if (!staging || !downloads || ![staging, downloads].every(l => l.enabled && l.availability_status === 'online')) return null;
    const find = dependencies.find || findPromotionHold;
    const job = await find(staging.id, downloads.id);
    signal.throwIfAborted();
    if (!job) return null;
    const promote = dependencies.promote || require('./promotePilot').promoteStagedJob;
    return { ...await promote(job.id, { config: options.config, locations, signal }), jobId: job.id };
}
async function findPromotionHold(stagingId, downloadsId) {
    const pool = require('../database/pool');
    const result = await pool.query(`SELECT j.id FROM download_jobs j JOIN posts p ON p.id=j.post_id
        WHERE (p.status='pending' OR (p.status='completed' AND j.is_redownload)) AND j.status='partial' AND j.retry_mode='manual'
          AND j.last_error_code='PILOT_AWAITING_PROMOTION'
          AND (j.is_redownload OR p.storage_location_id IS NULL OR p.storage_location_id=$2)
          AND EXISTS (SELECT 1 FROM download_files f WHERE f.job_id=j.id)
          AND NOT EXISTS (SELECT 1 FROM download_files f WHERE f.job_id=j.id AND f.status<>'completed'
            AND (f.partial_storage_location_id IS DISTINCT FROM $1 OR f.expected_bytes IS NULL
              OR f.downloaded_bytes<>f.expected_bytes OR f.partial_relative_path IS NULL))
        ORDER BY j.id LIMIT 1`, [stagingId, downloadsId]);
    return result.rows[0] || null;
}
module.exports = { recoverBeforeWork };
