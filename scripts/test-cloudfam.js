const path = require("node:path");
const fs = require("node:fs/promises");

const { launchBrowser } = require("../src/downloader/browser");

async function main() {
  const url = process.argv[2];

  if (!url) {
    throw new Error("Please provide a Cloudfam URL.");
  }

  const parsedUrl = new URL(url);

  if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "cloudfam.io") {
    throw new Error("Invalid Cloudfam URL.");
  }

  const downloadDir = path.resolve(__dirname, "../test-downloads");

  await fs.mkdir(downloadDir, {
    recursive: true,
  });

  const headless = process.argv.includes("--headless");

  const context = await launchBrowser(headless);

  try {
    const page = context.pages()[0] || (await context.newPage());

    console.log("Opening Cloudfam...");
    console.log("Enter premium key if requested.");

    const downloadPromise = page.waitForEvent("download", {
      timeout: 300000,
    });

    const navigationPromise = page
      .goto(url, {
        waitUntil: "domcontentloaded",
      })
      .catch((error) => {
        const message = error.message;

        const isDownloadNavigation =
          message.includes("ERR_ABORTED") ||
          message.includes("Download is starting");

        if (!isDownloadNavigation) {
          throw error;
        }
      });

    const [download] = await Promise.all([downloadPromise, navigationPromise]);

    const fileName = path.basename(download.suggestedFilename());

    const runDir = await fs.mkdtemp(path.join(downloadDir, "cloudfam-"));

    const filePath = path.join(runDir, fileName);

    console.log("Download started:", fileName);

    await download.saveAs(filePath);

    const stats = await fs.stat(filePath);

    console.log("Download completed!");
    console.log("File:", filePath);
    console.log("Size:", stats.size, "bytes");
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error("Error:", error.message);
  process.exitCode = 1;
});
