
const MAX_TIMER_MS = 2147483647;

const VALID_DOMAIN_PATTERN =
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;


function isPlainObject(value) {
    return (
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        (
            Object.getPrototypeOf(value) ===
                Object.prototype ||

            Object.getPrototypeOf(value) ===
                null
        )
    );
}


function isNonEmptyString(value) {
    return (
        typeof value === "string" &&
        value.trim().length > 0
    );
}


function isValidRSSURL(value) {
    if (!isNonEmptyString(value)) {
        return false;
    }

    if (value !== value.trim()) {
        return false;
    }

    try {
        const url = new URL(value);

        return (
            (
                url.protocol === "http:" ||
                url.protocol === "https:"
            ) &&
            Boolean(url.hostname)
        );

    } catch {
        return false;
    }
}


function isValidDomain(value) {
    return (
        isNonEmptyString(value) &&
        value.length <= 253 &&
        VALID_DOMAIN_PATTERN.test(value)
    );
}


function validateConfig(config) {
    const errors = [];

    if (!isPlainObject(config)) {
        return [
            "Configuration must be an object."
        ];
    }


    // =================================
    // RSS FEEDS
    // =================================

    if (!Array.isArray(config.rssFeeds)) {
        errors.push(
            "rssFeeds must be an array."
        );

    } else {
        const seenURLs = new Set();

        config.rssFeeds.forEach(
            (url, index) => {
                if (!isValidRSSURL(url)) {
                    errors.push(
                        `rssFeeds[${index}] must be a valid HTTP or HTTPS URL.`
                    );

                    return;
                }

                const normalizedURL =
                    new URL(url).href;

                if (seenURLs.has(normalizedURL)) {
                    errors.push(
                        `rssFeeds[${index}] is a duplicate RSS URL.`
                    );
                }

                seenURLs.add(normalizedURL);
            }
        );
    }


    // =================================
    // SUPPORTED HOSTS
    // =================================

    if (
        !isPlainObject(config.supportedHosts) ||
        Object.keys(config.supportedHosts).length === 0
    ) {
        errors.push(
            "supportedHosts must be a non-empty object."
        );

    } else {
        const seenDomains = new Map();

        for (
            const [host, domains]
            of Object.entries(config.supportedHosts)
        ) {
            if (!/^[a-z0-9][a-z0-9_-]*$/.test(host)) {
                errors.push(
                    `Invalid supported host name: ${host}`
                );
            }

            if (
                !Array.isArray(domains) ||
                domains.length === 0
            ) {
                errors.push(
                    `supportedHosts.${host} must contain a non-empty domain array.`
                );

                continue;
            }

            for (const domain of domains) {
                if (!isValidDomain(domain)) {
                    errors.push(
                        `Invalid domain in supportedHosts.${host}: ${String(domain)}`
                    );

                    continue;
                }

                const normalizedDomain =
                    domain.toLowerCase();

                if (
                    seenDomains.has(normalizedDomain)
                ) {
                    errors.push(
                        `Duplicate supported domain: ${domain}`
                    );

                } else {
                    seenDomains.set(
                        normalizedDomain,
                        host
                    );
                }
            }
        }

        const registeredDomains =
            [...seenDomains.entries()];

        for (
            let i = 0;
            i < registeredDomains.length;
            i++
        ) {
            for (
                let j = i + 1;
                j < registeredDomains.length;
                j++
            ) {
                const [domainA, hostA] =
                    registeredDomains[i];

                const [domainB, hostB] =
                    registeredDomains[j];

                if (hostA === hostB) {
                    continue;
                }

                const overlaps =
                    domainA.endsWith("." + domainB) ||
                    domainB.endsWith("." + domainA);

                if (overlaps) {
                    errors.push(
                        `Overlapping domains assigned to different hosts: ${domainA} and ${domainB}`
                    );
                }
            }
        }
    }


    // =================================
    // PREFERRED HOST
    // =================================

    if (!isNonEmptyString(config.preferredHost)) {
        errors.push(
            "preferredHost must be a non-empty string."
        );

    } else if (
        isPlainObject(config.supportedHosts) &&
        !Object.hasOwn(
            config.supportedHosts,
            config.preferredHost
        )
    ) {
        errors.push(
            "preferredHost must exist in supportedHosts."
        );
    }


    // =================================
    // CHECKING INTERVAL
    // =================================

    const interval =
        config.checkIntervalMinutes;

    if (
        typeof interval !== "number" ||
        !Number.isFinite(interval) ||
        interval <= 0 ||
        interval * 60000 < 1 ||
        interval * 60000 > MAX_TIMER_MS
    ) {
        errors.push(
            "checkIntervalMinutes must be a positive number within the supported timer range."
        );
    }


    // =================================
    // DOWNLOAD DIRECTORY
    // =================================

    if (
        !isNonEmptyString(config.downloadDirectory) ||
        config.downloadDirectory.includes("\0")
    ) {
        errors.push(
            "downloadDirectory must be a valid non-empty path string."
        );
    }


    // =================================
    // QUEUE SETTINGS
    // =================================

    if (config.processingOrder !== "oldest") {
        errors.push(
            'processingOrder must be "oldest".'
        );
    }

    if (config.emptyQueueBehavior !== "wait") {
        errors.push(
            'emptyQueueBehavior must be "wait".'
        );
    }

    if (
        config.skippedPostsBehavior !==
        "skip-session"
    ) {
        errors.push(
            'skippedPostsBehavior must be "skip-session".'
        );
    }

    return errors;
}


function assertValidConfig(config) {
    const errors = validateConfig(config);

    if (errors.length === 0) {
        return;
    }

    const message = [
        "Invalid application configuration:",
        "",
        ...errors.map(
            (error, index) =>
                `${index + 1}. ${error}`
        )
    ].join("\n");

    throw new Error(message);
}


module.exports = {
    isPlainObject,
    isNonEmptyString,
    isValidRSSURL,
    isValidDomain,
    validateConfig,
    assertValidConfig
};
