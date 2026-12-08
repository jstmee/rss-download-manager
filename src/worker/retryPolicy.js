// Existing persistent counter counts all scheduled retries over the job lifetime.
const MAX_BROWSER_TIMEOUT_RETRIES = 5;
function allowJobRetry({ retryable, interrupted, errorCode, automaticRetryCount }) {
    if (!retryable) return false;
    if (interrupted || errorCode !== 'BROWSER_TIMEOUT') return true;
    return Number(automaticRetryCount) < MAX_BROWSER_TIMEOUT_RETRIES;
}
module.exports = { allowJobRetry, MAX_BROWSER_TIMEOUT_RETRIES };
