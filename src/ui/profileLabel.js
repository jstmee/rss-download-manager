const fs = require('node:fs');
const path = require('node:path');
// Services use their loaded environment; standalone settings read the active file.
function activeProfile(env = process.env, readConfig = () => require('dotenv').parse(fs.readFileSync(path.resolve(__dirname, '../../.env')))) {
    if (env.NODE_ENV === 'test') return 'test';
    let name = env.RSS_PROFILE;
    if (!name) {
        try { name = readConfig().RSS_PROFILE || 'main'; }
        catch { return 'unknown'; }
    }
    return /^[a-z][a-z0-9-]{0,29}$/.test(name) ? name : 'unknown';
}
module.exports = { activeProfile };
