const { fetch } = require("undici");

class RssFetchError extends Error {
  constructor(
    message,
    { code = "RSS_FETCH_FAILED", statusCode = null, cause } = {},
  ) {
    super(message, { cause });

    this.name = "RssFetchError";

    this.code = code;

    this.statusCode = statusCode;
  }
}

async function fetchRss(
  url,
  { timeoutMs = 30000, maxResponseBytes = 5 * 1024 * 1024, signal } = {},
) {
  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch (error) {
    throw new RssFetchError("Invalid RSS URL.", {
      code: "RSS_INVALID_URL",
      cause: error,
    });
  }

  if (
    !["http:", "https:"].includes(parsedUrl.protocol) ||
    parsedUrl.username ||
    parsedUrl.password
  ) {
    throw new RssFetchError("Invalid RSS URL.", {
      code: "RSS_INVALID_URL",
    });
  }

  const timeoutSignal = AbortSignal.timeout(timeoutMs);

  const requestSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  let response;

  try {
    let currentUrl = parsedUrl;

    const maxRedirects = 5;

    for (let redirects = 0; ; redirects++) {
      response = await fetch(currentUrl, {
        method: "GET",

        signal: requestSignal,

        redirect: "manual",

        headers: {
          "User-Agent": "RSS-Download-Manager/1.1",

          Accept:
            "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
        },
      });

      const redirectStatuses = [301, 302, 303, 307, 308];

      if (!redirectStatuses.includes(response.status)) {
        break;
      }

      const location = response.headers.get("location");

      await response.body?.cancel().catch(() => {});

      if (redirects >= maxRedirects || !location) {
        throw new RssFetchError("Invalid or excessive RSS redirects.", {
          code: "RSS_REDIRECT_ERROR",
        });
      }

      let nextUrl;

      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        throw new RssFetchError("Invalid redirect destination.", {
          code: "RSS_REDIRECT_ERROR",
        });
      }

      if (
        !["http:", "https:"].includes(nextUrl.protocol) ||
        nextUrl.username ||
        nextUrl.password ||
        (currentUrl.protocol === "https:" && nextUrl.protocol === "http:")
      ) {
        throw new RssFetchError("Unsupported redirect destination.", {
          code: "RSS_REDIRECT_ERROR",
        });
      }

      currentUrl = nextUrl;
    }

    if (!response.ok) {
      throw new RssFetchError(`RSS server returned HTTP ${response.status}.`, {
        code: "RSS_HTTP_ERROR",

        statusCode: response.status,
      });
    }

    const contentLength = response.headers.get("content-length");

    if (contentLength !== null && Number(contentLength) > maxResponseBytes) {
      throw new RssFetchError("RSS response exceeds size limit.", {
        code: "RSS_RESPONSE_TOO_LARGE",
      });
    }

    if (!response.body) {
      throw new RssFetchError("RSS response has no body.", {
        code: "RSS_EMPTY_RESPONSE",
      });
    }

    const chunks = [];

    let totalBytes = 0;

    for await (const chunk of response.body) {
      requestSignal.throwIfAborted();

      totalBytes += chunk.byteLength;

      if (totalBytes > maxResponseBytes) {
        throw new RssFetchError("RSS response exceeds size limit.", {
          code: "RSS_RESPONSE_TOO_LARGE",
        });
      }

      chunks.push(Buffer.from(chunk));
    }

    const xml = Buffer.concat(chunks, totalBytes).toString("utf8");

    if (!xml.trim()) {
      throw new RssFetchError("RSS response is empty.", {
        code: "RSS_EMPTY_RESPONSE",
      });
    }

    return {
      xml,

      totalBytes,

      finalUrl: response.url,

      contentType: response.headers.get("content-type"),
    };
  } catch (error) {
    if (signal?.aborted) {
      signal.throwIfAborted();
    }

    if (timeoutSignal.aborted) {
      throw new RssFetchError("RSS request timed out.", {
        code: "RSS_TIMEOUT",
        cause: error,
      });
    }

    if (error instanceof RssFetchError) {
      throw error;
    }

    throw new RssFetchError("Unable to fetch RSS feed.", {
      code: "RSS_NETWORK_ERROR",
      cause: error,
    });
  } finally {
    if (response?.body && !response.bodyUsed) {
      await response.body.cancel().catch(() => {});
    }
  }
}

module.exports = {
  RssFetchError,
  fetchRss,
};
