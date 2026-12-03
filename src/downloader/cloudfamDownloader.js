
const path = require("node:path");

const {
    resolveCloudfamUrl,
    validateSourceUrl
} = require("./cloudfam");

const { downloadFile } = require("./httpDownloader");

const { executeWithRetry } = require("./downloadRetry");

const { DownloadError } = require("./downloadErrors");

async function downloadCloudfam(
    sourceUrl,
    downloadDirectory,
    options = {}
) {

    const {
        signal,
        retries = 5,
        maxUrlRenewals = 2
    } = options;

    sourceUrl = validateSourceUrl(sourceUrl);

    let details = null;
    let destination = null;
    let originalFileName = null;
    let renewalCount = 0;

    return executeWithRetry(async () => {

        signal?.throwIfAborted();

        if (!details) {

            console.log("Obtaining signed download URL...");

            details = await resolveCloudfamUrl(sourceUrl);

            signal?.throwIfAborted();

            if (originalFileName === null) {

                originalFileName = details.fileName;

                destination = path.resolve(
                    downloadDirectory,
                    originalFileName
                );

            } else if (
                details.fileName !== originalFileName
            ) {

                throw new DownloadError(
                    "Filename changed after URL renewal.",
                    {
                        code: "FILENAME_MISMATCH"
                    }
                );
            }
        }

        try {

            return await downloadFile(
                details.directUrl,
                destination,
                {
                    sourceUrl,
                    signal
                }
            );

        } catch (error) {

            if (signal?.aborted) {
                throw error;
            }

            if (error.renewUrl === true) {

                if (renewalCount >= maxUrlRenewals) {

                    throw new DownloadError(
                        "Signed URL renewal limit reached.",
                        {
                            code: "URL_RENEWAL_EXHAUSTED",
                            cause: error
                        }
                    );
                }

                renewalCount++;

                details = null;

                console.log(
                    `Signed URL renewal ${renewalCount}/${maxUrlRenewals}`
                );
            }

            throw error;
        }

    }, {
        signal,
        retries
    });
}

module.exports = {
    downloadCloudfam
};
