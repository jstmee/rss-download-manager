/**
 * 
 * 
 * responsible for reading and writing permanent data.
 */


const fs = require("node:fs");
const path = require("node:path");


const MAX_RENAME_ATTEMPTS = 6;

const INITIAL_RETRY_DELAY_MS = 50;

const MAX_RETRY_DELAY_MS = 500;

const RETRYABLE_RENAME_ERRORS = new Set([
    "EPERM",
    "EBUSY",
    "EACCES"
]);



const POSTS_FILE = path.join(
    __dirname,
    "..",
    "posts.json"
);

function initializeStorage() {
    if (!fs.existsSync(POSTS_FILE)) {
        fs.writeFileSync(POSTS_FILE, "[]", "utf8");

        console.log("Storage file created.");
    }

    const content = fs.readFileSync(POSTS_FILE, "utf8");

    if (content.trim() === "") {
        fs.writeFileSync(POSTS_FILE, "[]", "utf8");

        console.log("Empty storage file initialized.");
    }
}

function loadPosts() {
    const content = fs.readFileSync(POSTS_FILE, "utf8");

    const posts = JSON.parse(content);

    if (!Array.isArray(posts)) {
        throw new Error("Invalid posts.json structure");
    }

    return posts;
}


function sleepSync(milliseconds) {
    const buffer = new SharedArrayBuffer(4);

    const view = new Int32Array(buffer);

    Atomics.wait(
        view,
        0,
        0,
        milliseconds
    );
}


function renameWithRetry(
    sourcePath,
    destinationPath
) {
    for (
        let attempt = 1;
        attempt <= MAX_RENAME_ATTEMPTS;
        attempt++
    ) {
        try {
            fs.renameSync(
                sourcePath,
                destinationPath
            );

            return;

        } catch (error) {
            const isRetryable =
                RETRYABLE_RENAME_ERRORS.has(
                    error.code
                );

            const isFinalAttempt =
                attempt === MAX_RENAME_ATTEMPTS;

            if (
                !isRetryable ||
                isFinalAttempt
            ) {
                throw error;
            }

            const delay = Math.min(
                INITIAL_RETRY_DELAY_MS *
                    2 ** (attempt - 1),

                MAX_RETRY_DELAY_MS
            );

            sleepSync(delay);
        }
    }
}




function savePosts(posts) {
    const json = JSON.stringify(
        posts,
        null,
        4
    );

    const tempFile = POSTS_FILE + ".tmp";

    fs.writeFileSync(
        tempFile,
        json,
        "utf8"
    );

    renameWithRetry(
        tempFile,
        POSTS_FILE
    );
}


module.exports = {
    initializeStorage,
    loadPosts,
    savePosts,
    renameWithRetry
};