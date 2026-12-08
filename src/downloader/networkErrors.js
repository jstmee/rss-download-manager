
const { DownloadError } = require("./downloadErrors");

const UNDICI_RETRIED_CODES = new Set([
    "ECONNRESET",
    "ECONNREFUSED",
    "ENOTFOUND",
    "ENETDOWN",
    "ENETUNREACH",
    "EHOSTDOWN",
    "EHOSTUNREACH",
    "EPIPE",
    "UND_ERR_SOCKET"
]);

const RETRYABLE_CODES = new Set([
    "EAI_AGAIN",
    "ETIMEDOUT",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_BODY_TIMEOUT"
]);

function classifyNetworkError(error) {

    if (error instanceof DownloadError) {
        return error;
    }

    if (error?.cause instanceof DownloadError) return error.cause;

    const code = error?.code ?? error?.cause?.code;

    if (
        error?.name === "AbortError" ||
        error?.cause?.name === "AbortError" ||
        code === "ABORT_ERR" ||
        code === "UND_ERR_ABORTED"
    ) {
        return new DownloadError("Download cancelled.", {
            code: "DOWNLOAD_CANCELLED",
            cause: error
        });
    }

    if (code === "ENOSPC") {
        return new DownloadError("Insufficient disk space.", {
            code: "DISK_FULL",
            cause: error
        });
    }

    if (code === "EACCES" || code === "EPERM") {
        return new DownloadError("Permission denied.", {
            code: "PERMISSION_DENIED",
            cause: error
        });
    }

    if (UNDICI_RETRIED_CODES.has(code)) {
        return new DownloadError(
            "Network request failed.",
            {
                code: "NETWORK_ERROR",
                retryable: false,
                cause: error
            }
        );
    }

    if (RETRYABLE_CODES.has(code)) {
        return new DownloadError(
            "Temporary network failure.",
            {
                code: "NETWORK_ERROR",
                retryable: true,
                cause: error
            }
        );
    }

    return new DownloadError(
        "Unexpected download failure.",
        {
            code: "UNKNOWN_ERROR",
            cause: error
        }
    );
}

module.exports = {
    classifyNetworkError
};
