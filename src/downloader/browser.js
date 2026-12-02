
const { chromium } = require("playwright");
const path = require("node:path");

const PROFILE_DIR = path.resolve(
    __dirname,
    "../../.auth/cloudfam"
);

async function launchBrowser(headless = false) {
    const context = await chromium.launchPersistentContext(
        PROFILE_DIR,
        {
            headless: headless,
            acceptDownloads: true
        }
    );

    return context;
}

module.exports = {
    launchBrowser
};
