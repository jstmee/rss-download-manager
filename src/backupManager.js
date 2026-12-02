
const fs = require("node:fs");

const path = require("node:path");

const crypto = require("node:crypto");

const {
    assertValidConfig
} = require("./configValidator.js");

const {
    renameWithRetry
} = require("./storage.js");


const PROJECT_DIR = path.join(
    __dirname,
    ".."
);

const BACKUP_DIR = path.join(
    PROJECT_DIR,
    "backups",
    "snapshots"
);

const BACKUP_FILES = [
    "posts.json",
    "config.json"
];

const BACKUP_NAME_PATTERN =
    /^backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}$/;


function generateBackupName() {
    const timestamp = new Date()
        .toISOString()
        .replace(/[:.]/g, "-");

    const randomId = crypto
        .randomBytes(4)
        .toString("hex");

    return `backup-${timestamp}-${randomId}`;
}


function calculateHash(buffer) {
    return crypto
        .createHash("sha256")
        .update(buffer)
        .digest("hex");
}


function getBackupPath(name) {
    if (
        typeof name !== "string" ||
        !BACKUP_NAME_PATTERN.test(name)
    ) {
        throw new Error(
            "Invalid backup name."
        );
    }

    return path.join(
        BACKUP_DIR,
        name
    );
}


function validateFileContent(filename, buffer) {
    const content = JSON.parse(
        buffer.toString("utf8")
    );

    if (filename === "posts.json") {
        if (!Array.isArray(content)) {
            throw new Error(
                "Invalid posts.json structure."
            );
        }
    }

    if (filename === "config.json") {
        assertValidConfig(content);
    }

    return content;
}


function createBackup() {
    const files = {};

    for (const filename of BACKUP_FILES) {
        const sourcePath = path.join(
            PROJECT_DIR,
            filename
        );

        const buffer = fs.readFileSync(
            sourcePath
        );

        validateFileContent(
            filename,
            buffer
        );

        files[filename] = buffer;
    }

    fs.mkdirSync(BACKUP_DIR, {
        recursive: true
    });

    const name = generateBackupName();

    const finalPath = getBackupPath(name);

    const temporaryPath =
        finalPath + ".tmp";

    fs.mkdirSync(temporaryPath);

    try {
        const manifest = {
            version: 1,
            name,
            createdAt:
                new Date().toISOString(),
            files: {}
        };

        for (const filename of BACKUP_FILES) {
            const buffer = files[filename];

            const destination = path.join(
                temporaryPath,
                filename
            );

            fs.writeFileSync(
                destination,
                buffer
            );

            manifest.files[filename] = {
                size: buffer.length,
                sha256: calculateHash(buffer)
            };
        }

        fs.writeFileSync(
            path.join(
                temporaryPath,
                "manifest.json"
            ),
            JSON.stringify(
                manifest,
                null,
                4
            ),
            "utf8"
        );

        renameWithRetry(
            temporaryPath,
            finalPath
        );

        return {
            name,
            backupPath: finalPath,
            manifest
        };

    } catch (error) {
        fs.rmSync(temporaryPath, {
            recursive: true,
            force: true
        });

        throw error;
    }
}


function listBackups() {
    if (!fs.existsSync(BACKUP_DIR)) {
        return [];
    }

    const entries = fs.readdirSync(
        BACKUP_DIR,
        {
            withFileTypes: true
        }
    );

    return entries
        .filter(entry =>
            entry.isDirectory() &&
            BACKUP_NAME_PATTERN.test(
                entry.name
            )
        )
        .map(entry => entry.name)
        .sort()
        .reverse();
}


function verifyBackup(name) {
    const backupPath = getBackupPath(
        name
    );

    const directoryInfo = fs.lstatSync(
        backupPath
    );

    if (
        !directoryInfo.isDirectory() ||
        directoryInfo.isSymbolicLink()
    ) {
        throw new Error(
            "Invalid backup directory."
        );
    }

    const manifestPath = path.join(
        backupPath,
        "manifest.json"
    );

    const manifest = JSON.parse(
        fs.readFileSync(
            manifestPath,
            "utf8"
        )
    );

    if (
        manifest.version !== 1 ||
        manifest.name !== name ||
        !manifest.files
    ) {
        throw new Error(
            "Invalid backup manifest."
        );
    }

    const verifiedFiles = {};

    for (const filename of BACKUP_FILES) {
        const filePath = path.join(
            backupPath,
            filename
        );

        const info = fs.lstatSync(
            filePath
        );

        if (
            !info.isFile() ||
            info.isSymbolicLink()
        ) {
            throw new Error(
                `Invalid backup file: ${filename}`
            );
        }

        const buffer = fs.readFileSync(
            filePath
        );

        const expected =
            manifest.files[filename];

        if (!expected) {
            throw new Error(
                `Missing manifest entry: ${filename}`
            );
        }

        if (
            buffer.length !== expected.size
        ) {
            throw new Error(
                `File size mismatch: ${filename}`
            );
        }

        const actualHash =
            calculateHash(buffer);

        if (
            actualHash !== expected.sha256
        ) {
            throw new Error(
                `Checksum mismatch: ${filename}`
            );
        }

        validateFileContent(
            filename,
            buffer
        );

        verifiedFiles[filename] = buffer;
    }

    return {
        name,
        backupPath,
        manifest,
        verifiedFiles
    };
}


function restoreBackup(name) {
    const backup = verifyBackup(name);

    const currentPostsPath = path.join(
        PROJECT_DIR,
        "posts.json"
    );

    const temporaryPath =
        currentPostsPath + ".restore.tmp";

    const recoveryPath = path.join(
        PROJECT_DIR,
        "backups",
        "pre-restore-" + generateBackupName()
    );

    fs.mkdirSync(recoveryPath, {
        recursive: true
    });

    for (const filename of BACKUP_FILES) {
        const sourcePath = path.join(
            PROJECT_DIR,
            filename
        );

        if (fs.existsSync(sourcePath)) {
            fs.copyFileSync(
                sourcePath,
                path.join(
                    recoveryPath,
                    filename
                ),
                fs.constants.COPYFILE_EXCL
            );
        }
    }

    fs.writeFileSync(
        temporaryPath,
        backup.verifiedFiles["posts.json"],
        {
            flag: "wx"
        }
    );

    renameWithRetry(
        temporaryPath,
        currentPostsPath
    );

    return {
        restoredFrom: name,
        recoveryPath,
        restoredFile: currentPostsPath
    };
}


module.exports = {
    generateBackupName,
    calculateHash,
    getBackupPath,
    validateFileContent,
    createBackup,
    listBackups,
    verifyBackup,
    restoreBackup
};
