
const { launchBrowser } = require("./browser");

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

async function resolveCloudfamUrl(sourceUrl) {

    sourceUrl = validateSourceUrl(sourceUrl);

    const context = await launchBrowser(true);

    try {

        const page =
            context.pages()[0] ||
            await context.newPage();

        const [download] = await Promise.all([

            page.waitForEvent("download", {
                timeout: 300_000
            }),

            page.goto(sourceUrl, {
                waitUntil: "domcontentloaded"
            }).catch(error => {

                if (
                    !error.message.includes("ERR_ABORTED") &&
                    !error.message.includes("Download is starting")
                ) {
                    throw error;
                }
            })
        ]);

        const directUrl = download.url();

        const fileName = validateFileName(
            download.suggestedFilename()
        );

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
            directUrl,
            fileName
        };

    } finally {

        await context.close();
    }
}

module.exports = {
    validateSourceUrl,
    validateFileName,
    resolveCloudfamUrl
};
