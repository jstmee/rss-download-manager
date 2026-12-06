const {
    fetchRss
} = require("../src/rss-monitor/fetcher");


async function main() {
    const url = process.argv[2];

    if (!url) {
        throw new Error(
            "Please provide an RSS feed URL."
        );
    }

    console.log("Fetching RSS feed...");

    const startTime = Date.now();

    const result = await fetchRss(url);

    const duration =
        Date.now() - startTime;

    console.log(
        "RSS fetched successfully."
    );

    console.log(
        `Response size: ${result.totalBytes} bytes`
    );

    console.log(
        `Content type: ${result.contentType}`
    );

    console.log(
        `Duration: ${duration} ms`
    );

    console.log(
        "\nFirst 500 characters:\n"
    );

    console.log(
        result.xml.slice(0, 500)
    );
}


main().catch(error => {
    console.error(
        "RSS fetch failed:",
        error.message
    );

    console.error(
        "Error code:",
        error.code
    );

    process.exitCode = 1;
});