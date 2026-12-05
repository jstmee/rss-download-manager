
function parseRetryAfter(value, now = Date.now()) {

    if (typeof value !== "string") {
        return null;
    }

    value = value.trim();

    if (!value) {
        return null;
    }

    if (/^\d+$/.test(value)) {

        const milliseconds = Number(value) * 1000;

        return Number.isSafeInteger(milliseconds)
            ? milliseconds
            : Infinity;
    }

    const timestamp = Date.parse(value);

    if (!Number.isFinite(timestamp)) {
        return null;
    }

    if (new Date(timestamp).toUTCString() !== value) {
        return null;
    }

    return Math.max(0, timestamp - now);
}

module.exports = {
    parseRetryAfter
};
