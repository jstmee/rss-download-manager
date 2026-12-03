
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const {
    Agent,
    RetryAgent,
    fetch
} = require("undici");

test("Automatically recover interrupted HTTP stream", {
    timeout: 15000
}, async () => {

    const totalBytes = 1024 * 1024;
    const halfBytes = totalBytes / 2;

    const originalData = Buffer.alloc(totalBytes);

    for (let i = 0; i < totalBytes; i++) {
        originalData[i] = i % 251;
    }

    const etag = '"test-file-v1"';

    let requestCount = 0;
    let resumedFrom = null;

    const server = http.createServer((req, res) => {

        requestCount++;

        if (requestCount === 1) {

            res.writeHead(200, {
                "Content-Length": totalBytes,
                "Accept-Ranges": "bytes",
                "ETag": etag
            });

            res.write(
                originalData.subarray(0, halfBytes),
                () => {
                    setTimeout(() => {
                        res.destroy();
                    }, 100);
                }
            );

            return;
        }

        const range = req.headers.range;

        const match = /^bytes=(\d+)-(\d*)$/.exec(
            range || ""
        );

        if (!match) {
            res.writeHead(400);
            res.end("Missing Range header");
            return;
        }

        const start = Number(match[1]);

        const end = match[2]
            ? Number(match[2])
            : totalBytes - 1;

        if (
            start < 0 ||
            end < start ||
            end >= totalBytes
        ) {
            res.writeHead(416);
            res.end();
            return;
        }

        resumedFrom = start;

        res.writeHead(206, {
            "Content-Length": end - start + 1,
            "Content-Range":
                `bytes ${start}-${end}/${totalBytes}`,
            "Accept-Ranges": "bytes",
            "ETag": etag
        });

        res.end(
            originalData.subarray(start, end + 1)
        );
    });

    const retryAgent = new RetryAgent(
        new Agent(),
        {
            maxRetries: 2,
            minTimeout: 10,
            maxTimeout: 100,
            methods: ["GET"]
        }
    );

    try {

        await new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", resolve);
        });

        const port = server.address().port;

        const response = await fetch(
            `http://127.0.0.1:${port}/download`,
            {
                dispatcher: retryAgent
            }
        );

        assert.equal(response.status, 200);

        const downloadedData = Buffer.from(
            await response.arrayBuffer()
        );

        assert.equal(requestCount, 2);

        assert.ok(resumedFrom > 0);

        assert.ok(resumedFrom <= halfBytes);

        assert.equal(
            downloadedData.length,
            totalBytes
        );

        assert.deepEqual(
            downloadedData,
            originalData
        );

        console.log(
            "Total HTTP requests:", requestCount
        );

        console.log(
            "Automatically resumed from byte:",
            resumedFrom
        );

        console.log(
            "All downloaded bytes verified."
        );

    } finally {

        await retryAgent.destroy();

        await new Promise(resolve => {
            server.close(resolve);
        });
    }
});
