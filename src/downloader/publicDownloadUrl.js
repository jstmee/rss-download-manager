const dns = require('node:dns');
const { BlockList, isIP } = require('node:net');
const { DownloadError } = require('./downloadErrors');

// Conservative IPv4-only policy for native provider downloads.
const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10],
  ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3]
]) blocked.addSubnet(address, prefix, 'ipv4');

function unsafeDestination() {
  return new DownloadError('Download destination is not a permitted public IPv4 endpoint.', { code: 'UNSAFE_DOWNLOAD_DESTINATION' });
}

function validatePublicDownloadUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw unsafeDestination(); }
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      isIP(host) || host.includes(':') || !host.includes('.') || host.endsWith('.') ||
      /(?:^|\.)(localhost|local|internal|invalid|test|onion|home\.arpa)$/.test(host)) {
    throw unsafeDestination();
  }
  return url.href;
}

function isPublicIPv4(address) {
  return isIP(address) === 4 && !blocked.check(address, 'ipv4');
}

// The socket uses these exact DNS results, not a second unchecked lookup.
function createPublicLookup(lookup = dns.lookup) {
  return (hostname, options, callback) => {
    lookup(hostname, { family: 4, all: true }, (error, addresses) => {
      if (error) return callback(error);
      if (!addresses.length || addresses.some(a => a.family !== 4 || !isPublicIPv4(a.address))) {
        return callback(unsafeDestination());
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, 4);
    });
  };
}
module.exports = { validatePublicDownloadUrl, isPublicIPv4, createPublicLookup };
