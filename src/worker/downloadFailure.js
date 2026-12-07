// Never persist raw browser messages: they can contain signed URLs or credentials.
const messages = Object.freeze({
    UNSAFE_DOWNLOAD_DESTINATION: 'Download destination is not a permitted public HTTPS endpoint.',
    BROWSER_START_FAILED: 'Browser initialization failed; check installation and profile availability.',
    BROWSER_RESOLUTION_FAILED: 'Browser could not resolve the download; inspect browser configuration and provider availability.',
    UNSAFE_FILENAME: 'Provider supplied an unsafe filename.',
    UNKNOWN_ERROR: 'Unexpected downloader error; inspect the failing component.',
    NETWORK_ERROR: 'Network request failed.',
    SERVER_ERROR: 'Download server returned an error.',
    RATE_LIMITED: 'Download server rate limit reached.',
    REQUEST_TIMEOUT: 'HTTP request timed out.',
    BROWSER_TIMEOUT: 'Browser did not receive a download event in time; check authentication and link availability.',
    FILE_GONE: 'Remote file is permanently unavailable.',
    FILE_NOT_FOUND: 'Remote file not found.',
    SIGNED_URL_REJECTED: 'Signed download URL rejected.',
    URL_RENEWAL_EXHAUSTED: 'Signed URL renewal limit reached.',
    FILENAME_MISMATCH: 'Filename changed during download.',
    DISK_FULL: 'Insufficient disk space.',
    PERMISSION_DENIED: 'Storage permission denied.',
    PRECONDITION_FAILED: 'Remote file identity check failed.',
    INVALID_RANGE: 'Server rejected the requested byte range.',
    PILOT_RECOVERY_REQUIRED: 'Existing file records require recovery.',
    PILOT_UNSUPPORTED_HOST: 'No supported Cloudfam links for this job.',
    PILOT_INVALID_FILE: 'Staged file validation failed.',
    DOWNLOAD_CLAIM_LOST: 'Worker ownership could not be confirmed.',
    DOWNLOAD_CANCELLED: 'Download interrupted by shutdown.',
    PILOT_DOWNLOAD_FAILED: 'Unexpected staging failure; inspect retained files.'
});
// Job-level retries are separate from immediate HTTP retries.
const temporaryCodes = new Set([
    'NETWORK_ERROR', 'SERVER_ERROR', 'RATE_LIMITED', 'REQUEST_TIMEOUT',
    'BROWSER_TIMEOUT', 'SIGNED_URL_REJECTED', 'URL_RENEWAL_EXHAUSTED',
    'DOWNLOAD_CANCELLED', 'DISK_FULL', 'ECONNRESET', 'ECONNREFUSED',
    'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ENETUNREACH', 'ENETDOWN',
    'EHOSTUNREACH', 'EHOSTDOWN', 'EPIPE', 'UND_ERR_SOCKET',
    'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'
]);
function describeDownloadFailure(error, { interrupted = false } = {}) {
    let code = 'PILOT_DOWNLOAD_FAILED';
    if (interrupted) code = 'DOWNLOAD_CANCELLED';
    else if (error?.name === 'TimeoutError') code = 'BROWSER_TIMEOUT';
    else if (error?.code === 'ENOSPC') code = 'DISK_FULL';
    else if (['EACCES', 'EPERM'].includes(error?.code)) code = 'PERMISSION_DENIED';
    else if (typeof error?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(error.code)) code = error.code;
    // A generic wrapper must not hide a known underlying failure. Never copy raw messages.
    if (!interrupted && ['UNKNOWN_ERROR', 'PILOT_DOWNLOAD_FAILED'].includes(code)) {
        const seen = new Set([error]);
        for (let cause = error?.cause; cause && !seen.has(cause); cause = cause.cause) {
            seen.add(cause);
            if (cause.name === 'TimeoutError') { code = 'BROWSER_TIMEOUT'; break; }
            if (cause.code === 'ENOSPC') { code = 'DISK_FULL'; break; }
            if (['EACCES', 'EPERM'].includes(cause.code)) { code = 'PERMISSION_DENIED'; break; }
            if (typeof cause.code === 'string' && (Object.hasOwn(messages, cause.code) || temporaryCodes.has(cause.code)) && cause.code !== 'UNKNOWN_ERROR' && cause.code !== 'PILOT_DOWNLOAD_FAILED') { code = cause.code; break; }
        }
    }
    const errorMessage = Object.hasOwn(messages, code) ? messages[code] : 'Download operation failed; inspect retained files.';
    const retryAfterMs = Number.isSafeInteger(error?.retryAfterMs) && error.retryAfterMs >= 0 && error.retryAfterMs <= 2147483647 ? error.retryAfterMs : 0;
    return { errorCode: code, errorMessage, retryAfterMs, interrupted, retryable: temporaryCodes.has(code) };
}
module.exports = { describeDownloadFailure };
