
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

    let directUrl;
    let fileName;

    try {
        const page = context.pages()[0]
            || await context.newPage();

        console.log("Obtaining authorized download URL...");

        const downloadPromise = page.waitForEvent(
            "download",
            { timeout: 60000 }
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

        directUrl = download.url();
        fileName = download.suggestedFilename();

        const signedUrl = new URL(directUrl);

        console.log("Filename:", fileName);

        console.log(
            "URL validity (seconds):",
            signedUrl.searchParams.get("X-Amz-Expires")
        );

        await download.cancel();

    } finally {
        await context.close();
    }

    console.log("Browser closed.");
    console.log("Testing native HTTP access...");

    const response = await fetch(directUrl, {
        method: "GET",
        headers: {
            Range: "bytes=0-1023"
        },
        redirect: "error",
        signal: AbortSignal.timeout(30000)
    });

    try {
        console.log("\n--- HTTP Information ---");

        console.log("Status:", response.status);

        console.log(
            "Content-Length:",
            response.headers.get("content-length")
        );

        console.log(
            "Content-Range:",
            response.headers.get("content-range")
        );

        console.log(
            "Accept-Ranges:",
            response.headers.get("accept-ranges")
        );

        console.log(
            "Content-Type:",
            response.headers.get("content-type")
        );

        console.log(
            "ETag:",
            response.headers.get("etag")
        );

        if (response.status === 206) {
            console.log("Partial download supported.");

        } else if (response.status === 200) {
            console.log("Native HTTP access works.");
            console.log("Range request was ignored.");

        } else {
            console.log("Native HTTP test failed.");
        }

    } finally {
        await response.body?.cancel();
    }

    console.log("\nTest completed.");
}

main().catch((error) => {
    console.error("Error type:", error.name);
    process.exitCode = 1;
});
