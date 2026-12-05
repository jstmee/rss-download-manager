
const {
    launchBrowser
} = require("../src/downloader/browser");

async function main() {
    const url = process.argv[2];

    if (!url) {
        throw new Error("Please provide a Cloudfam URL.");
    }

    const parsedUrl = new URL(url);

    if (
        parsedUrl.protocol !== "https:" ||
        parsedUrl.hostname !== "cloudfam.io"
    ) {
        throw new Error("Invalid Cloudfam URL.");
    }

    const context = await launchBrowser(true);

    try {
        const page = context.pages()[0]
            || await context.newPage();

        console.log("Opening Cloudfam...");

        const downloadPromise = page.waitForEvent(
            "download",
            {
                timeout: 60000
            }
        );

        const navigationPromise = page.goto(url, {
            waitUntil: "domcontentloaded"
        }).catch((error) => {
            const message = error.message;

            if (
                !message.includes("ERR_ABORTED") &&
                !message.includes("Download is starting")
            ) {
                throw error;
            }
        });

        const [download] = await Promise.all([
            downloadPromise,
            navigationPromise
        ]);

        const downloadUrl = new URL(download.url());

        console.log("\n--- Download Information ---");

        console.log(
            "Filename:",
            download.suggestedFilename()
        );

        console.log(
            "Protocol:",
            downloadUrl.protocol
        );

        console.log(
            "Hostname:",
            downloadUrl.hostname
        );

        console.log(
            "Same hostname:",
            downloadUrl.hostname === parsedUrl.hostname
        );

        console.log(
            "Has query parameters:",
            downloadUrl.searchParams.size > 0
        );

        console.log(
            "Query parameter names:",
            [...downloadUrl.searchParams.keys()]
        );

        await download.cancel();

        console.log("\nInvestigation completed.");

    } finally {
        await context.close();
    }
}

main().catch((error) => {
    console.error("Error:", error.message);
    process.exitCode = 1;
});
