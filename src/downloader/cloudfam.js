const { DownloadError } = require("./downloadErrors");
const { launchBrowser } = require("./browser");

const { validatePublicDownloadUrl } = require("./publicDownloadUrl");

function validateSourceUrl(sourceUrl) {
  const url = new URL(sourceUrl);

  if (
    url.protocol !== "https:" ||
    url.hostname !== "cloudfam.io" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Invalid Cloudfam source URL.");
  }

  return url.href;
}

function validateFileName(fileName) {
  if (
    typeof fileName !== "string" ||
    !fileName ||
    fileName === "." ||
    fileName === ".." ||
    /[<>:"/\\|?*\x00-\x1F]/.test(fileName) ||
    /[. ]$/.test(fileName) ||
    /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(fileName)
  ) {
    throw new DownloadError("Unsafe download filename.", { code: "UNSAFE_FILENAME" });
  }

  return fileName;
}

function validateDirectUrl(directUrl) {
  return validatePublicDownloadUrl(directUrl);
}

function unavailablePage(status, text = '') {
  if (status === 410 || (status === 200 && /\b410 Gone\b/i.test(text) && /This file is currently unavailable/i.test(text))) {
    return new DownloadError("Remote file is gone.", { code: "FILE_GONE", statusCode: 410 });
  }
  if (status === 404) return new DownloadError("Remote file not found.", { code: "FILE_NOT_FOUND", statusCode: 404 });
  return null;
}

async function resolveCloudfamUrl(sourceUrl, { signal } = {}) {
  sourceUrl = validateSourceUrl(sourceUrl);

  signal?.throwIfAborted();
  let context;
  try { context = await launchBrowser(true); } catch (cause) {
    throw new DownloadError("Browser initialization failed.", { code: "BROWSER_START_FAILED", cause });
  }

  let closing;
  const close = () => closing ||= context.close().catch(() => {});
  const abort = () => { void close(); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    signal?.throwIfAborted();
    const page = context.pages()[0] || (await context.newPage());

    const [download] = await Promise.all([
      page.waitForEvent("download", {
        timeout: 30000,
      }),

      page
        .goto(sourceUrl, {
          waitUntil: "domcontentloaded",
        })
        .then(async response => {
          if (!response || response.url() !== sourceUrl) return;
          const status = response.status();
          const text = status === 200 ? await page.locator('body').innerText({ timeout: 3000 }) : '';
          const failure = unavailablePage(status, text);
          if (failure) throw failure;
        })
        .catch((error) => {
          if (
            !error.message.includes("ERR_ABORTED") &&
            !error.message.includes("Download is starting")
          ) {
            throw error;
          }
        }),
    ]);

    const directUrl = download.url();

    const fileName = validateFileName(download.suggestedFilename());

    await download.cancel();

    return {
      sourceUrl,
      directUrl: validateDirectUrl(directUrl),
      fileName,
    };
  } catch (cause) {
    if (cause instanceof DownloadError) throw cause;
    const code = cause?.name === "TimeoutError" ? "BROWSER_TIMEOUT" : "BROWSER_RESOLUTION_FAILED";
    throw new DownloadError("Browser download resolution failed.", { code, cause });
  } finally {
    signal?.removeEventListener("abort", abort);
    await close();
  }
}

module.exports = {
    validateSourceUrl,
    validateFileName,
    validateDirectUrl,
    resolveCloudfamUrl,
    unavailablePage
};