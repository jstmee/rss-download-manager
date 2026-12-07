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

async function resolveCloudfamUrl(sourceUrl) {
  sourceUrl = validateSourceUrl(sourceUrl);

  let context;
  try { context = await launchBrowser(true); } catch (cause) {
    throw new DownloadError("Browser initialization failed.", { code: "BROWSER_START_FAILED", cause });
  }

  try {
    const page = context.pages()[0] || (await context.newPage());

    const [download] = await Promise.all([
      page.waitForEvent("download", {
        timeout: 30000,
      }),

      page
        .goto(sourceUrl, {
          waitUntil: "domcontentloaded",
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
    await context.close();
  }
}

module.exports = {
    validateSourceUrl,
    validateFileName,
    validateDirectUrl,
    resolveCloudfamUrl
};