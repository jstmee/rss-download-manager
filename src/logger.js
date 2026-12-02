
const fs = require("node:fs");
const path = require("node:path");
const util = require("node:util");

const LOG_DIR = path.join(
    __dirname,
    "..",
    "logs"
);

const LOG_FILE = path.join(
    LOG_DIR,
    "rss.log"
);

function initializeLogger() {
    fs.mkdirSync(LOG_DIR, {
        recursive: true
    });
}

function writeLog(level, ...args) {
    const timestamp = new Date().toISOString();

    const message = util.format(...args);

    const line =
        "[" + timestamp + "] " +
        "[" + level + "] " +
        message + "\n";

    fs.appendFileSync(
        LOG_FILE,
        line,
        "utf8"
    );
}

function info(...args) {
    writeLog("INFO", ...args);
}

function error(...args) {
    writeLog("ERROR", ...args);
}

function warn(...args) {
    writeLog("WARN", ...args);
}

module.exports = {
    initializeLogger,
    info,
    error,
    warn
};
