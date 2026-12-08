const http = require("node:http");

const PORT = 3001;

const posts = [
    {
        id: 10001,
        title: "Sample Archive One",
        date: new Date(
            Date.now() - 120000
        ).toUTCString(),
        links: [
            "https://cloudfam.io/sample-one"
        ]
    },
    {
        id: 10002,
        title: "Sample Archive Two",
        date: new Date(
            Date.now() - 60000
        ).toUTCString(),
        links: [
            "https://krakenfiles.com/sample-two"
        ]
    },
    {
        id: 10003,
        title: "Sample Multipart Archive",
        date: new Date().toUTCString(),
        links: [
            "https://cloudfam.io/sample-part-one",
            "https://cloudfam.io/sample-part-two"
        ]
    }
];


function generateRSS() {
    const items = posts.map(post => {
        const links = post.links
            .map(url =>
                `<a href="${url}">Download</a>`
            )
            .join("\n");

        return `
            <item>
                <title>${post.title}</title>

                <link>https://example.com/topic/${post.id}/</link>

                <pubDate>${post.date}</pubDate>

                <description><![CDATA[
                    ${links}
                ]]></description>
            </item>
        `;
    }).join("\n");

    return `<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0">
            <channel>
                <title>Local Test Feed</title>

                <link>https://example.com/</link>

                <description>Test RSS Feed</description>

                ${items}
            </channel>
        </rss>
    `;
}


const server = http.createServer(
    (request, response) => {
        if (request.url !== "/rss") {
            response.writeHead(404);
            response.end("Not found");
            return;
        }

        response.writeHead(
            200,
            {
                "Content-Type":
                    "application/rss+xml; charset=utf-8"
            }
        );

        response.end(generateRSS());

        console.log(
            "RSS feed requested:",
            new Date().toISOString()
        );
    }
);


server.listen(
    PORT,
    "127.0.0.1",
    () => {
        console.log(
            `Test RSS server: http://127.0.0.1:${PORT}/rss`
        );
    }
);