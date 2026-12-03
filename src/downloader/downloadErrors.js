
class DownloadError extends Error {
    constructor(message, options = {}) {
        super(message, {
            cause: options.cause
        });

        this.name = "DownloadError";
        this.code = options.code ?? "DOWNLOAD_ERROR";
        this.retryable = options.retryable ?? false;
        this.renewUrl = options.renewUrl ?? false;
        this.statusCode = options.statusCode ?? null;
        this.retryAfterMs = options.retryAfterMs ?? null;
    }
}

module.exports = {
    DownloadError
};
