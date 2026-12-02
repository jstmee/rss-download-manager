
const {
    XMLParser,
    XMLValidator
} = require("fast-xml-parser");


// =====================================
// FETCH RSS
// =====================================


async function fetchRSS(url, signal) {
    const timeoutSignal =
        AbortSignal.timeout(30000);

    const combinedSignal = signal
        ? AbortSignal.any([
            signal,
            timeoutSignal
        ])
        : timeoutSignal;

    combinedSignal.throwIfAborted();

    const response = await fetch(url, {
        signal: combinedSignal
    });

    if (!response.ok) {
        throw new Error(
            `HTTP Error: ${response.status}`
        );
    }

    return await response.text();
}



// =====================================
// VALIDATE XML
// =====================================

function validateXML(xml) {
    if (typeof xml !== "string") {
        throw new Error(
            "XML response must be a string"
        );
    }

    if (xml.trim() === "") {
        throw new Error(
            "Empty XML response"
        );
    }

    const result = XMLValidator.validate(xml);

    if (result !== true) {
        const error = result.err;

        throw new Error(
            `Invalid XML: ${error.msg} ` +
            `(line ${error.line}, column ${error.col})`
        );
    }

    return true;
}


// =====================================
// PARSE RSS XML
// =====================================

function parseRSS(xml) {
    validateXML(xml);

    const parser = new XMLParser({
        parseTagValue: false,

        isArray: (tagName, jPath) =>
            jPath === "rss.channel.item"
    });

    return parser.parse(xml);
}


// =====================================
// EXPORT FUNCTIONS
// =====================================

module.exports = {
    fetchRSS,
    validateXML,
    parseRSS
};
