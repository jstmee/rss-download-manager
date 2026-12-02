const {
    loadPosts,
    savePosts
} = require("./storage.js");

const {
    extractURLInfo,
    generateUniqueId
} = require("./post.js");

function resolvePostId(identifier) {
    const value = identifier.trim();

    if (/^https?:\/\//i.test(value)) {
        const info = extractURLInfo(value);

        return generateUniqueId(
            info.website,
            info.postId
        );
    }

    if (/^[a-z0-9.-]+_\d+$/i.test(value)) {
        return value.toLowerCase();
    }

    throw new Error(
        "Provide a valid post URL or unique ID."
    );
}

function findPost(identifier) {
    const uniqueId = resolvePostId(identifier);

    const posts = loadPosts();

    return posts.find(
        post => post.uniqueId === uniqueId
    ) ?? null;
}


function completePost(identifier) {
    const uniqueId = resolvePostId(identifier);

    const posts = loadPosts();

    const post = posts.find(
        item => item.uniqueId === uniqueId
    );

    if (post) {
        if (post.status === "completed") {
            return {
                action: "already-completed",
                post
            };
        }

        post.status = "completed";

        post.completedAt =
            new Date().toISOString();

        post.completionMethod = "external";

        post.ignoredAt = null;

        post.ignoreReason = null;

        savePosts(posts);

        return {
            action: "updated",
            post
        };
    }

    if (!/^https?:\/\//i.test(identifier.trim())) {
        throw new Error(
            "Unknown post. Provide its original URL to register it."
        );
    }

    const url = identifier.trim();

    const info = extractURLInfo(url);

    const newPost = {
        uniqueId: uniqueId,

        title: "",

        url: url,

        website: info.website,

        postId: info.postId,

        slug: info.slug,

        publishedAt: null,

        discoveredAt: null,

        registeredAt: new Date().toISOString(),

        description: "",

        allLinks: [],

        links: {},

        folderName: null,

        status: "completed",

        completedAt: new Date().toISOString(),

        completionMethod: "external",

        ignoredAt: null,

        ignoreReason: null
    };

    posts.push(newPost);

    savePosts(posts);

    return {
        action: "created",
        post: newPost
    };
}

function restorePost(identifier) {
    const uniqueId = resolvePostId(identifier);

    const posts = loadPosts();

    const post = posts.find(
        item => item.uniqueId === uniqueId
    );

    if (!post) {
        throw new Error("Post not found.");
    }

    if (post.status === "pending") {
        return false;
    }

    post.status = "pending";

    post.completedAt = null;

    post.completionMethod = null;

    post.ignoredAt = null;

    post.ignoreReason = null;

    post.restoredAt =
        new Date().toISOString();

    savePosts(posts);

    return true;
}

function ignorePost(identifier, reason) {
    const validReasons = new Set([
        "dead-links",
        "not-interested",
        "other"
    ]);

    if (!validReasons.has(reason)) {
        throw new Error("Invalid ignore reason.");
    }

    const uniqueId = resolvePostId(identifier);

    const posts = loadPosts();

    const post = posts.find(
        item => item.uniqueId === uniqueId
    );

    if (!post) {
        throw new Error("Post not found.");
    }

    if (post.status === "completed") {
        throw new Error(
            "Restore the completed post before ignoring it."
        );
    }

    if (post.status === "ignored") {
        return false;
    }

    post.status = "ignored";

    post.ignoredAt =
        new Date().toISOString();

    post.ignoreReason = reason;

    savePosts(posts);

    return true;
}

function searchPosts(query) {
    const searchTerm = query
        .trim()
        .toLowerCase();

    if (!searchTerm) {
        throw new Error("Search query is empty.");
    }

    const posts = loadPosts();

    return posts.filter(post => {
        const fields = [
            post.title,
            post.uniqueId,
            post.url,
            post.website,
            post.postId,
            post.slug
        ];

        return fields.some(field =>
            String(field ?? "")
                .toLowerCase()
                .includes(searchTerm)
        );
    });
}

function listPosts(status = "all") {
    const validStatuses = new Set([
        "all",
        "pending",
        "completed",
        "ignored"
    ]);

    if (!validStatuses.has(status)) {
        throw new Error("Invalid post status.");
    }

    const posts = loadPosts();

    if (status === "all") {
        return posts;
    }

    return posts.filter(
        post => post.status === status
    );
}

function getStats() {
    const posts = loadPosts();

    const stats = {
        total: posts.length,

        pending: 0,

        completed: 0,

        ignored: 0,

        other: 0,

        completionMethods: {
            manual: 0,
            previous: 0,
            external: 0,
            other: 0
        },

        ignoreReasons: {
            "dead-links": 0,
            "not-interested": 0,
            other: 0
        }
    };

    for (const post of posts) {
        switch (post.status) {
            case "pending":
                stats.pending++;
                break;

            case "completed":
                stats.completed++;

                if (
                    Object.hasOwn(
                        stats.completionMethods,
                        post.completionMethod
                    )
                ) {
                    stats.completionMethods[
                        post.completionMethod
                    ]++;
                } else {
                    stats.completionMethods.other++;
                }

                break;

            case "ignored":
                stats.ignored++;

                if (
                    Object.hasOwn(
                        stats.ignoreReasons,
                        post.ignoreReason
                    )
                ) {
                    stats.ignoreReasons[
                        post.ignoreReason
                    ]++;
                } else {
                    stats.ignoreReasons.other++;
                }

                break;

            default:
                stats.other++;
        }
    }

    return stats;
}

module.exports = {
    resolvePostId,
    findPost,
    completePost,
    restorePost,
    ignorePost,
    searchPosts,
    listPosts,
    getStats
};