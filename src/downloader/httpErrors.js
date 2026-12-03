const { STATUS_CODES } = require("node:http");

const { DownloadError } = require("./downloadErrors");

const { parseRetryAfter } = require("./retryAfter");

function classifyHttpError(statusCode, headers) {
  const message = STATUS_CODES[statusCode] || "Unexpected HTTP response";

  const options = {
    statusCode,
  };

  switch (statusCode) {
    case 401:
    case 403:
      return new DownloadError(message, {
        ...options,
        code: "SIGNED_URL_REJECTED",
        retryable: true,
        renewUrl: true,
      });

    case 404:
      return new DownloadError(message, {
        ...options,
        code: "FILE_NOT_FOUND",
      });

    case 408:
      return new DownloadError(message, {
        ...options,
        code: "REQUEST_TIMEOUT",
        retryable: true,
      });

    case 412:
      return new DownloadError(message, {
        ...options,
        code: "PRECONDITION_FAILED",
      });

    case 416:
      return new DownloadError(message, {
        ...options,
        code: "INVALID_RANGE",
      });

    case 429:
      return new DownloadError(message, {
        ...options,
        code: "RATE_LIMITED",
        retryable: true,
        retryAfterMs: parseRetryAfter(headers?.get("retry-after")),
      });
    case 500:
    case 502:
    case 503:
    case 504:
      return new DownloadError(message, {
        ...options,
        code: "SERVER_ERROR",
      });

    default:
      return new DownloadError(message, {
        ...options,
        code: "UNEXPECTED_HTTP_STATUS",
      });
  }
}

module.exports = {
  classifyHttpError,
};
