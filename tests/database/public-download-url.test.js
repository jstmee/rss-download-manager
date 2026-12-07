const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validatePublicDownloadUrl, isPublicIPv4, createPublicLookup } = require('../../src/downloader/publicDownloadUrl');

test('New public storage hostnames do not require an allowlist', () => {
  for (const host of ['files.cloudfam.io', 'new-storage.example.com', 'bucket.s3.amazonaws.com']) {
    const url = `https://${host}/file?signature=synthetic`;
    assert.equal(validatePublicDownloadUrl(url), url);
  }
});
test('Unsafe URL forms are rejected', () => {
  for (const url of ['http://example.com', 'https://user:pass@example.com', 'https://example.com:8443', 'https://example.com/#fragment', 'https://127.0.0.1', 'https://2130706433', 'https://[::1]', 'https://localhost', 'https://foo.local']) {
    assert.throws(() => validatePublicDownloadUrl(url), { code: 'UNSAFE_DOWNLOAD_DESTINATION' });
  }
});
test('Nonpublic and reserved IP addresses are blocked', () => {
  for (const ip of ['0.0.0.0','10.1.2.3','100.64.0.1','127.0.0.1','169.254.169.254','172.31.0.1','192.168.0.1','198.18.0.1','203.0.113.1','224.0.0.1','255.255.255.255','::ffff:127.0.0.1']) assert.equal(isPublicIPv4(ip), false, ip);
  assert.equal(isPublicIPv4('1.1.1.1'), true);
});
function resolve(addresses, all = false) {
  return new Promise((resolve, reject) => createPublicLookup((host, options, cb) => {
    assert.deepEqual(options, { family: 4, all: true });
    cb(null, addresses);
  })('example.com', { all }, (err, address, family) => err ? reject(err) : resolve({ address, family })));
}
test('Socket lookup returns the checked public address', async () => {
  assert.deepEqual(await resolve([{address:'1.1.1.1',family:4}]), {address:'1.1.1.1',family:4});
});
test('Socket lookup rejects mixed public and private DNS results', async () => {
  await assert.rejects(resolve([{address:'1.1.1.1',family:4},{address:'127.0.0.1',family:4}], true), {code:'UNSAFE_DOWNLOAD_DESTINATION'});
});
