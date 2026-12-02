
const cheerio = require("cheerio");

const config = require("../config.json");


// Extract a valid HTTP/HTTPS hostname

function getURLHostname(link) {
    try {
        const url = new URL(link);

        if (
            url.protocol !== "https:" &&
            url.protocol !== "http:"
        ) {
            return null;
        }

        return url.hostname.toLowerCase();

    } catch {
        return null;
    }
}


// Identify a configured hosting service

function getHostName(link) {
    const hostname = getURLHostname(link);

    if (!hostname) {
        return null;
    }

    for (const [hostName, domains] of
        Object.entries(config.supportedHosts)) {

        const matched = domains.some(domain => {
            domain = domain.toLowerCase();

            return (
                hostname === domain ||
                hostname.endsWith("." + domain)
            );
        });

        if (matched) {
            return hostName;
        }
    }

    return null;
}


// Extract all valid anchor URLs

function extractAllLinks(description) {
    const $ = cheerio.load(description ?? "");

    const links = new Set();

    $("a[href]").each((index, element) => {
        const href = $(element)
            .attr("href")
            ?.trim();

        if (href && getURLHostname(href)) {
            links.add(href);
        }
    });

    return [...links];
}


// Extract only supported download links

function extractDownloadLinks(description) {
    const allLinks = extractAllLinks(description);

    return allLinks.filter(
        link => getHostName(link) !== null
    );
}


// Classify supported and unknown links

function classifyLinks(links) {
    const supported = Object.create(null);

    const unknown = Object.create(null);

    for (const link of new Set(links)) {
        const hostname = getURLHostname(link);

        if (!hostname) {
            continue;
        }

        const host = getHostName(link);

        if (host) {
            if (!Object.hasOwn(supported, host)) {
                supported[host] = [];
            }

            supported[host].push(link);

        } else {
            if (!Object.hasOwn(unknown, hostname)) {
                unknown[hostname] = [];
            }

            unknown[hostname].push(link);
        }
    }

    return {
        supported,
        unknown
    };
}


// Group supported download links

function groupLinksByHost(links) {
    return classifyLinks(links).supported;
}


// Retrieve all known links for a saved post

function getPostAllLinks(post) {
    const storedLinks = Array.isArray(post.allLinks)
        ? post.allLinks
        : [];

    const legacyLinks = Object.values(
        post.links ?? {}
    ).flat();

    const descriptionLinks = extractAllLinks(
        post.description ?? ""
    );

    return [
        ...new Set([
            ...storedLinks,
            ...legacyLinks,
            ...descriptionLinks
        ])
    ];
}


// Display preferred host first

function getOrderedHosts(groupedLinks) {
    const hosts = Object.keys(groupedLinks);

    const preferred = config.preferredHost;

    if (!hosts.includes(preferred)) {
        return hosts;
    }

    return [
        preferred,
        ...hosts.filter(
            host => host !== preferred
        )
    ];
}


// Export public functions

module.exports = {
    getURLHostname,
    getHostName,
    extractAllLinks,
    extractDownloadLinks,
    classifyLinks,
    groupLinksByHost,
    getPostAllLinks,
    getOrderedHosts
};
