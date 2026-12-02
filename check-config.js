
const fs = require("node:fs");

const path = require("node:path");

const {
    assertValidConfig
} = require("./src/configValidator.js");


function main() {
    const configPath = path.join(
        __dirname,
        "config.json"
    );

    const content = fs.readFileSync(
        configPath,
        "utf8"
    );

    const config = JSON.parse(content);

    assertValidConfig(config);

    console.log(
        "Configuration is valid."
    );

    console.log(
        "RSS feeds:",
        config.rssFeeds.length
    );

    console.log(
        "Preferred host:",
        config.preferredHost
    );

    console.log(
        "Supported hosts:",
        Object.keys(config.supportedHosts).length
    );

    console.log(
        "Checking interval:",
        config.checkIntervalMinutes,
        "minutes"
    );

    console.log(
        "Download directory:",
        config.downloadDirectory
    );

    if (config.rssFeeds.length === 0) {
        console.warn(
            "Warning: No RSS feeds configured."
        );
    }
}


try {
    main();

} catch (error) {
    console.error(error.message);

    process.exitCode = 1;
}
