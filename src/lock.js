
const fs = require("node:fs");

const path = require("node:path");

const crypto = require("node:crypto");


const LOCK_FILE = path.join(
    __dirname,
    "..",
    "app.lock"
);


let ownedToken = null;


// =====================================
// READ LOCK INFORMATION
// =====================================

function readLock() {
    try {
        const content = fs.readFileSync(
            LOCK_FILE,
            "utf8"
        );

        return JSON.parse(content);

    } catch (error) {
        if (error.code === "ENOENT") {
            return null;
        }

        throw error;
    }
}


// =====================================
// CHECK WHETHER PROCESS EXISTS
// =====================================

function isProcessRunning(pid) {
    if (
        !Number.isSafeInteger(pid) ||
        pid <= 0
    ) {
        return false;
    }

    try {
        process.kill(pid, 0);

        return true;

    } catch (error) {
        if (error.code === "ESRCH") {
            return false;
        }

        if (error.code === "EPERM") {
            return true;
        }

        throw error;
    }
}


// =====================================
// ACQUIRE APPLICATION LOCK
// =====================================

function acquireLock(
    application = "rss-download-manager"
) {
    if (ownedToken !== null) {
        throw new Error(
            "This process already owns the application lock."
        );
    }

    const token = crypto.randomUUID();

    const lockInfo = {
        pid: process.pid,

        application,

        startedAt: new Date().toISOString(),

        token
    };

    let fd;

    try {
        fd = fs.openSync(
            LOCK_FILE,
            "wx"
        );

    } catch (error) {
        if (error.code === "EEXIST") {
            throw new Error(
                "Application is locked. " +
                "Another instance may be running. " +
                "Check app.lock before continuing."
            );
        }

        throw error;
    }

    try {
        fs.writeFileSync(
            fd,

            JSON.stringify(
                lockInfo,
                null,
                4
            ),

            "utf8"
        );

        fs.fsyncSync(fd);

    } catch (error) {
        fs.closeSync(fd);

        fs.unlinkSync(LOCK_FILE);

        throw error;
    }

    fs.closeSync(fd);

    ownedToken = token;

    return lockInfo;
}


// =====================================
// RELEASE APPLICATION LOCK
// =====================================

function releaseLock() {
    if (ownedToken === null) {
        return false;
    }

    const currentLock = readLock();

    if (currentLock === null) {
        ownedToken = null;

        return false;
    }

    if (
        currentLock.token !== ownedToken ||
        currentLock.pid !== process.pid
    ) {
        ownedToken = null;

        throw new Error(
            "Application lock ownership has changed."
        );
    }

    fs.unlinkSync(LOCK_FILE);

    ownedToken = null;

    return true;
}


// =====================================
// EXPORT FUNCTIONS
// =====================================

module.exports = {
    acquireLock,
    releaseLock,
    readLock,
    isProcessRunning
};
