const { launchBrowser } = require('../src/downloader/browser');

async function main() {
    const url = new URL(process.argv[2]);
    if (url.protocol !== 'https:' || url.hostname !== 'cloudfam.io' || url.username || url.password) {
        throw new Error('Invalid Cloudfam URL.');
    }
    const context = await launchBrowser(true);
    let directUrl, fileName;
    try {
        const page = context.pages()[0] || await context.newPage();
        console.log('Obtaining authorized download URL...');
        const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 60000 }),
            page.goto(url.href, { waitUntil: 'domcontentloaded' }).catch(error => {
                if (!/ERR_ABORTED|Download is starting/.test(error.message)) throw error;
            })
        ]);
        directUrl = download.url();
        fileName = download.suggestedFilename();
        await download.cancel();
    } finally {
        await context.close();
    }
    const destination = new URL(directUrl);
    if (destination.protocol !== 'https:' || destination.username || destination.password) throw new Error('Invalid download destination.');
    console.log('Filename:', fileName);
    console.log('Download host:', destination.hostname);
    const response = await fetch(directUrl, {
        headers: { Range: 'bytes=0-1023', 'Accept-Encoding': 'identity' },
        redirect: 'error', signal: AbortSignal.timeout(30000)
    });
    try {
        console.log('HTTP status:', response.status);
        for (const name of [
            'content-length', 'content-range', 'content-type', 'content-encoding',
            'accept-ranges', 'etag', 'last-modified', 'content-md5', 'content-digest',
            'repr-digest', 'digest', 'x-amz-checksum-sha256', 'x-amz-checksum-sha1',
            'x-amz-checksum-crc32', 'x-amz-checksum-crc32c', 'x-amz-checksum-crc64nvme',
            'x-amz-checksum-type', 'x-amz-mp-parts-count'
        ]) console.log(`${name}:`, response.headers.get(name) ?? 'Not provided');
        if (!response.ok) throw new Error('HTTP inspection failed.');
        const etag = response.headers.get('etag') || '';
        if (/^"[a-f0-9]{32}"$/i.test(etag)) console.log('Possible MD5 ETag; compare with local file.');
        else if (/^"[a-f0-9]{32}-\d+"$/i.test(etag)) console.log('Possible multipart ETag; not a direct full-file MD5.');
        else console.log('No recognized checksum-like ETag.');
        console.log('Range checksums may describe only the requested bytes.');
    } finally {
        await response.body?.cancel();
    }
}
main().catch(error => {
    console.error('Inspection failed:', error.name);
    process.exitCode = 1;
});
