
const fs = require("node:fs/promises");
const path = require("node:path");
const lockfile = require("proper-lockfile");

const { DownloadError } = require("./downloadErrors");

async function withDownloadLock(
    directory,
    operation,
    options = {}
) {

    const { signal } = options;

    signal?.throwIfAborted();

    const absoluteDirectory = path.resolve(directory);

    await fs.mkdir(absoluteDirectory, {
        recursive: true
    });

    const controller = new AbortController();

    const operationSignal = signal
        ? AbortSignal.any([
            signal,
            controller.signal
        ])
        : controller.signal;

    let release;
    let compromisedError = null;

    try {

        release = await lockfile.lock(
            absoluteDirectory,
            {
                realpath: true,
                stale: 60_000,
                update: 10_000,
                retries: 0,

                onCompromised(error) {

                    compromisedError = new DownloadError(
                        "Download folder lock was compromised.",
                        {
                            code: "LOCK_COMPROMISED",
                            cause: error
                        }
                    );

                    controller.abort(compromisedError);
                }
            }
        );

    } catch (error) {

        if (error.code === "ELOCKED") {

            throw new DownloadError(
                "Download folder is already locked.",
                {
                    code: "DOWNLOAD_FOLDER_LOCKED",
                    cause: error
                }
            );
        }

        throw error;
    }

    try {

        operationSignal.throwIfAborted();

        const result = await operation(operationSignal);

        operationSignal.throwIfAborted();

        return result;

    } finally {

        if (!compromisedError) {
            await release();
        }
    }
}

module.exports = {
    withDownloadLock
};
