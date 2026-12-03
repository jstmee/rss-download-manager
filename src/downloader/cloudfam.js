const { launchBrowser } = require("./browser");

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  "cloudfam.5f1152de9384726a60aaad71768e5346.r2.cloudflarestorage.com",
]);

function validateSourceUrl(sourceUrl) {
  const url = new URL(sourceUrl);

  if (
    url.protocol !== "https:" ||
    url.hostname !== "cloudfam.io" ||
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
    throw new Error("Unsafe download filename.");
  }

  return fileName;
}

function validateDirectUrl(directUrl) {
  const url = new URL(directUrl);

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !ALLOWED_DOWNLOAD_HOSTS.has(url.hostname)
  ) {
    throw new Error("Untrusted signed download URL.");
  }

  return url.href;
}

async function resolveCloudfamUrl(sourceUrl) {
  sourceUrl = validateSourceUrl(sourceUrl);

  const context = await launchBrowser(true);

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

    const parsedUrl = new URL(directUrl);

    if (
      parsedUrl.protocol !== "https:" ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      throw new Error("Invalid signed download URL.");
    }

    return {
      sourceUrl,
      directUrl: validateDirectUrl(directUrl),
      fileName,
    };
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