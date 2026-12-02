
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const PROJECT_DIR = __dirname;

const VERSION = require("./package.json").version;

const RELEASE_NAME =
    `rss-download-manager-v${VERSION}`;

const RELEASE_DIR = path.join(
    PROJECT_DIR,
    "releases"
);

const ZIP_FILE = path.join(
    RELEASE_DIR,
    `${RELEASE_NAME}.zip`
);

const RELEASE_FILES = [
    "index.js",
    "manage.js",
    "backup.js",
    "check-config.js",
    "release.js",
    "package.json",
    "package-lock.json",
    "config.example.json",
    "README.md",
    "CHANGELOG.md",
    ".gitignore",
    "src",
    "tests"
];

function createRelease() {
    for (const filename of RELEASE_FILES) {
        const source = path.join(
            PROJECT_DIR,
            filename
        );

        if (!fs.existsSync(source)) {
            throw new Error(
                `Required release file missing: ${filename}`
            );
        }
    }

    fs.mkdirSync(RELEASE_DIR, {
        recursive: true
    });

    if (fs.existsSync(ZIP_FILE)) {
        throw new Error(
            "Release ZIP already exists. " +
            "Move or rename it before creating another."
        );
    }

    const temporaryDirectory = fs.mkdtempSync(
        path.join(RELEASE_DIR, ".build-")
    );

    const stagingDirectory = path.join(
        temporaryDirectory,
        RELEASE_NAME
    );

    const temporaryZip = path.join(
        temporaryDirectory,
        "release.zip"
    );

    try {
        fs.mkdirSync(stagingDirectory);

        for (const filename of RELEASE_FILES) {
            fs.cpSync(
                path.join(PROJECT_DIR, filename),
                path.join(stagingDirectory, filename),
                {
                    recursive: true
                }
            );
        }

        execFileSync(
            "tar.exe",
            [
                "-a",
                "-c",
                "-f",
                temporaryZip,
                "-C",
                temporaryDirectory,
                RELEASE_NAME
            ],
            {
                stdio: "inherit"
            }
        );

        fs.copyFileSync(
            temporaryZip,
            ZIP_FILE,
            fs.constants.COPYFILE_EXCL
        );

        console.log(
            "\nRelease created successfully."
        );

        console.log("Version:", VERSION);

        console.log("ZIP:", ZIP_FILE);

        console.log(
            "Size:",
            fs.statSync(ZIP_FILE).size,
            "bytes"
        );

    } finally {
        fs.rmSync(temporaryDirectory, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 100
        });
    }
}

try {
    createRelease();
} catch (error) {
    console.error(
        "Release failed:",
        error.message
    );

    process.exitCode = 1;
}
