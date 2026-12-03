const {
    acquireLock,
    releaseLock
} = require("./src/lock.js");

const {
    initializeStorage
} = require("./src/storage.js");

const {
    createCLI,
    askConfirmation,
    askIgnoreReason,
    closeCLI
} = require("./src/cli.js");

const {
    displayDownloadLinks,
    displayUnknownLinks
} = require("./src/display.js");

const {
    classifyLinks,
    getPostAllLinks
} = require("./src/links.js");

const {
    resolvePostId,
    findPost,
    completePost,
    restorePost,
    ignorePost,
    searchPosts,
    listPosts,
    getStats
} = require("./src/postManager.js");


function displayHelp() {
    console.log(`
RSS Download Manager - Post Management

Usage:
    node manage.js <command> [argument]

Commands:

    complete <URL or ID>
        Mark a post as completed.

    restore <URL or ID>
        Restore a post to pending.

    ignore <URL or ID>
        Ignore a specific post.

    info <URL or ID>
        Display saved post information.

    search <query>
        Search posts.

    list [status]
        List all, pending, completed or ignored posts.

    stats
        Display storage statistics.

    help
        Display available commands.

IMPORTANT:
Stop the main application before running
commands that modify posts.json.
`);
}

function displayPostList(posts) {
    if (posts.length === 0) {
        console.log("No matching posts found.");

        return;
    }

    for (let i = 0; i < posts.length; i++) {
        const post = posts[i];

        console.log("\n" + (i + 1) + ".");

        console.log(
            "Title:",
            post.title || "Untitled"
        );

        console.log("ID:", post.uniqueId);

        console.log("Status:", post.status);

        console.log("URL:", post.url);
    }

    console.log("\nTotal Results:", posts.length);
}

function displayPostInfo(post) {
    console.log("\n========== POST INFORMATION ==========");

    console.log("Title:", post.title || "Untitled");

    console.log("Unique ID:", post.uniqueId);

    console.log("Website:", post.website);

    console.log("Post ID:", post.postId);

    console.log("URL:", post.url);

    console.log("Status:", post.status);

    console.log("Published:", post.publishedAt);

    console.log("Discovered:", post.discoveredAt);

    console.log("Registered:", post.registeredAt ?? null);

    console.log("Completed:", post.completedAt);

    console.log("Completion Method:", post.completionMethod);

    console.log("Ignored At:", post.ignoredAt);

    console.log("Ignore Reason:", post.ignoreReason);

    console.log("Folder:", post.folderName);

    const allLinks = getPostAllLinks(post);

    const classified = classifyLinks(allLinks);

    console.log("\n---------- SUPPORTED LINKS ----------");

    displayDownloadLinks(classified.supported);

    displayUnknownLinks(post);

    console.log("======================================");
}

function displayStats() {
    const stats = getStats();

    console.log("\n========== STORAGE STATISTICS ==========");

    console.log("Total Posts:", stats.total);

    console.log("Pending Posts:", stats.pending);

    console.log("Completed Posts:", stats.completed);

    console.log("Ignored Posts:", stats.ignored);

    console.log("Other Statuses:", stats.other);

    console.log("\nCompletion Methods:");

    console.log("Automatic:", stats.completionMethods.automatic);

    console.log("Previous:", stats.completionMethods.previous);

    console.log("External:", stats.completionMethods.external);

    console.log("Other:", stats.completionMethods.other);

    console.log("\nIgnore Reasons:");

    console.log(
        "Dead Links:",
        stats.ignoreReasons["dead-links"]
    );

    console.log(
        "Not Interested:",
        stats.ignoreReasons["not-interested"]
    );

    console.log(
        "Other:",
        stats.ignoreReasons.other
    );

    console.log("========================================");
}

async function handleComplete(rl, identifier) {
    const post = findPost(identifier);

    if (post) {
        console.log("Post found.");

        console.log("Title:", post.title || "Untitled");

        console.log("Current Status:", post.status);

        if (post.status === "completed") {
            console.log("Post is already completed.");

            return;
        }
    } else {
        if (!/^https?:\/\//i.test(identifier.trim())) {
            throw new Error(
                "Provide the original URL to register an unknown post."
            );
        }

        console.log("Post not found in storage.");

        console.log(
            "Unique ID:",
            resolvePostId(identifier)
        );

        console.log(
            "A new completion record will be created."
        );
    }

    const confirmed = await askConfirmation(
        rl,
        "Mark this post as completed?"
    );

    if (!confirmed) {
        console.log("Operation cancelled.");

        return;
    }

    const result = completePost(identifier);

    if (result.action === "created") {
        console.log(
            "New completion record created."
        );
    } else if (result.action === "updated") {
        console.log(
            "Post successfully marked as completed."
        );
    } else {
        console.log("Post is already completed.");
    }
}

async function handleRestore(rl, identifier) {
    const post = findPost(identifier);

    if (!post) {
        throw new Error("Post not found.");
    }

    console.log("Title:", post.title || "Untitled");

    console.log("Current Status:", post.status);

    if (post.status === "pending") {
        console.log("Post is already pending.");

        return;
    }

    const confirmed = await askConfirmation(
        rl,
        "Restore this post to pending?"
    );

    if (!confirmed) {
        console.log("Operation cancelled.");

        return;
    }

    restorePost(identifier);

    console.log("Post restored successfully.");
}

async function handleIgnore(rl, identifier) {
    const post = findPost(identifier);

    if (!post) {
        throw new Error("Post not found.");
    }

    console.log("Title:", post.title || "Untitled");

    console.log("Current Status:", post.status);

    if (post.status === "completed") {
        throw new Error(
            "Restore the completed post before ignoring it."
        );
    }

    if (post.status === "ignored") {
        console.log("Post is already ignored.");

        return;
    }

    const reason = await askIgnoreReason(rl);

    if (reason === null) {
        console.log("Operation cancelled.");

        return;
    }

    const confirmed = await askConfirmation(
        rl,
        "Ignore this post?"
    );

    if (!confirmed) {
        console.log("Operation cancelled.");

        return;
    }

    ignorePost(identifier, reason);

    console.log("Post ignored successfully.");
}


async function main() {
    initializeStorage();

    const command =
        process.argv[2]?.toLowerCase() ?? "help";

    const argument =
        process.argv.slice(3).join(" ").trim();

    let rl = null;

    try {
        switch (command) {
            case "complete":
                if (!argument) {
                    throw new Error(
                        "Provide a post URL or unique ID."
                    );
                }

                rl = createCLI();

                await handleComplete(rl, argument);

                break;

            case "restore":
                if (!argument) {
                    throw new Error(
                        "Provide a post URL or unique ID."
                    );
                }

                rl = createCLI();

                await handleRestore(rl, argument);

                break;

            case "ignore":
                if (!argument) {
                    throw new Error(
                        "Provide a post URL or unique ID."
                    );
                }

                rl = createCLI();

                await handleIgnore(rl, argument);

                break;

            case "info": {
                if (!argument) {
                    throw new Error(
                        "Provide a post URL or unique ID."
                    );
                }

                const post = findPost(argument);

                if (!post) {
                    throw new Error("Post not found.");
                }

                displayPostInfo(post);

                break;
            }

            case "search":
                if (!argument) {
                    throw new Error(
                        "Provide a search query."
                    );
                }

                displayPostList(
                    searchPosts(argument)
                );

                break;

            case "list":
                displayPostList(
                    listPosts(
                        argument.toLowerCase() || "all"
                    )
                );

                break;

            case "stats":
                displayStats();

                break;

            case "help":
                displayHelp();

                break;

            default:
                throw new Error(
                    "Unknown command. Use help."
                );
        }

    } finally {
        if (rl) {
            closeCLI(rl);
        }
    }
}


async function runManagement() {
    acquireLock("post-management");

    try {
        await main();

    } finally {
        releaseLock();
    }
}


runManagement().catch(error => {
    console.error(
        "Error:",
        error.message
    );

    process.exitCode = 1;
});

