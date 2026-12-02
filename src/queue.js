
const config = require("../config.json");

const {
    setTimeout: sleep
} = require("node:timers/promises");

const {
    loadPosts,
    savePosts
} = require("./storage.js");

const {
    assignFolderName,
    createDownloadFolder
} = require("./folders.js");

const {
    displayQueueStats,
    displayPost,
    displayCommands
} = require("./display.js");

const {
    askCommand
} = require("./cli.js");

const {
    handleCommand
} = require("./commands.js");


const EMPTY_QUEUE_WAIT_MS = 5000;

let isRunning = false;

let sleepController = null;


// Determine sorting timestamp

function getPostTimestamp(post) {
    const dates = [
        post.publishedAt,
        post.discoveredAt
    ];

    for (const value of dates) {
        if (!value) {
            continue;
        }

        const timestamp = Date.parse(value);

        if (Number.isFinite(timestamp)) {
            return timestamp;
        }
    }

    return Number.MAX_SAFE_INTEGER;
}


// Generate the pending queue

function getPendingPosts(posts, skippedPosts) {
    const pendingPosts = posts.filter(post => {
        return (
            post.status === "pending" &&
            !skippedPosts.has(post.uniqueId)
        );
    });

    pendingPosts.sort((a, b) => {
        const timeA = getPostTimestamp(a);

        const timeB = getPostTimestamp(b);

        if (timeA !== timeB) {
            return timeA - timeB;
        }

        return a.uniqueId.localeCompare(b.uniqueId);
    });

    return pendingPosts;
}


// Select the oldest eligible post

function getNextPost(posts, skippedPosts) {
    const pendingPosts = getPendingPosts(
        posts,
        skippedPosts
    );

    return pendingPosts[0] ?? null;
}


// Prepare a post for downloading

function preparePost(uniqueId) {
    const posts = loadPosts();

    const post = posts.find(
        item => item.uniqueId === uniqueId
    );

    if (!post) {
        throw new Error("Post not found in storage");
    }

    if (post.status !== "pending") {
        return null;
    }

    if (!post.folderName) {
        post.folderName = assignFolderName(
            post,
            posts
        );

        savePosts(posts);
    }

    createDownloadFolder(post);

    return post;
}


// Process commands for one post


async function processPost(
    rl,
    post,
    skippedPosts
) {
    displayPost(post);

    while (isRunning) {
        displayCommands();

        const command =
            await askCommand(rl);

        if (!isRunning) {
            return "quit";
        }

        const action =
            await handleCommand(
                rl,
                command,
                post,
                skippedPosts
            );

        if (action === "next") {
            return "next";
        }

        if (action === "quit") {
            return "quit";
        }

        if (action === "refresh") {
            const latestPost = loadPosts().find(
                item =>
                    item.uniqueId === post.uniqueId
            );

            if (
                !latestPost ||
                latestPost.status !== "pending"
            ) {
                return "next";
            }

            post = latestPost;

            console.log(
                "\nPost information refreshed."
            );

            displayPost(post);
        }
    }

    return "quit";
}



// Request queue shutdown

function stopQueue() {
    isRunning = false;

    sleepController?.abort();
}


// Main queue processing loop

async function startQueue(rl) {
    if (isRunning) {
        return;
    }

    if (config.processingOrder !== "oldest") {
        throw new Error("Unsupported processing order");
    }

    if (config.emptyQueueBehavior !== "wait") {
        throw new Error("Unsupported empty queue behavior");
    }

    if (config.skippedPostsBehavior !== "skip-session") {
        throw new Error("Unsupported skipped posts behavior");
    }

    isRunning = true;

    const skippedPosts = new Set();

    let waitingMessageShown = false;

    console.log("\nManual download queue started.");

    try {
        while (isRunning) {
            const posts = loadPosts();

            const nextPost = getNextPost(
                posts,
                skippedPosts
            );

            if (!nextPost) {
                if (!waitingMessageShown) {
                    console.log(
                        "\nNo eligible pending posts."
                    );

                    console.log(
                        "Waiting for new posts..."
                    );

                    console.log(
                        "Press Ctrl+C to stop."
                    );

                    waitingMessageShown = true;
                }

                sleepController = new AbortController();

                try {
                    await sleep(
                        EMPTY_QUEUE_WAIT_MS,
                        undefined,
                        {
                            signal: sleepController.signal
                        }
                    );
                } catch (error) {
                    if (error.name !== "AbortError") {
                        throw error;
                    }
                } finally {
                    sleepController = null;
                }

                continue;
            }

            waitingMessageShown = false;

            const post = preparePost(
                nextPost.uniqueId
            );

            if (!post) {
                continue;
            }

            displayQueueStats(loadPosts());

            console.log(
                "Skipped This Session:",
                skippedPosts.size
            );

            const action = await processPost(
                rl,
                post,
                skippedPosts
            );

            if (action === "quit") {
                stopQueue();

                break;
            }
        }
    } finally {
        isRunning = false;

        console.log("\nManual download queue stopped.");
    }
}


// Export public functions

module.exports = {
    getPendingPosts,
    getNextPost,
    preparePost,
    startQueue,
    stopQueue
};
