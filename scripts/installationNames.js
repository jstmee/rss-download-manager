const { randomBytes } = require('node:crypto');
function installationNames() {
    const suffix = randomBytes(12).toString('hex');
    return { database: `rss_main_${suffix}`, role: `rss_app_${suffix}` };
}
function profileDatabase(name) {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,29}$/.test(name)) throw Error('Invalid profile name');
    return `rss_p_${name.replaceAll('-', '_')}_${randomBytes(12).toString('hex')}`;
}
module.exports = { installationNames, profileDatabase };
