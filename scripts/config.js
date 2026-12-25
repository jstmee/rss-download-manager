const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const fields = {
    'staging-cleanup': ['WORKER_STAGING_CLEANUP', 'automatic', ['automatic', 'manual']],
    'download-mode': ['WORKER_DOWNLOAD_MODE', 'manual', ['manual', 'delayed', 'automatic']],
    'download-delay': ['WORKER_DOWNLOAD_DELAY_SECONDS', '60', 1, 3600],
    'worker-poll-ms': ['WORKER_POLL_INTERVAL_MS', '5000', 1000, 60000],
    'rss-poll-ms': ['RSS_POLL_INTERVAL_MS', '10000', 1000, 60000],
    'rss-fetch-timeout-ms': ['RSS_FETCH_TIMEOUT_MS', '30000', 1000, 120000],
    'rss-concurrency': ['RSS_MAX_CONCURRENT_FEEDS', '3', 1, 20],
    'rss-max-posts': ['RSS_MAX_POSTS_PER_FEED', '20', 1, 1000],
};
function validateValue(name, value) {
    if (!Object.hasOwn(fields, name)) throw Error('Unknown or protected setting: ' + name);
    const [key, , rule, max] = fields[name];
    if (typeof value !== 'string' || (Array.isArray(rule) ? !rule.includes(value) : !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < rule || Number(value) > max)) throw Error('Invalid value for ' + name);
    return { key, value: Array.isArray(rule) ? value : String(Number(value)) };
}
function updateText(text, key, value) {
    const pattern = new RegExp('^\\s*(?:export[ \\t]+)?' + key + '[ \\t]*=', 'm');
    // Append only after removing all existing definitions; preserve other lines verbatim.
    const lines = text.split(/\r?\n/);
    const matches = lines.filter(line => pattern.test(line));
    if (matches.some(line => !new RegExp('^\\s*(?:export[ \\t]+)?'+key+'[ \\t]*=[ \\t]*(?:[a-zA-Z0-9-]+|[\"\'][a-zA-Z0-9-]+[\"\'])?[ \\t]*(?:#.*)?$').test(line))) throw Error('Existing setting has unsupported syntax; edit it manually.');
    return lines.filter(line => !pattern.test(line)).join('\n').replace(/\n*$/, '\n') + key + '=' + value + '\n';
}
async function main(args = process.argv.slice(2)) {
    const [action, name, value] = args;
    if (!action || action === 'help') { console.log('config show | config set NAME VALUE\n' + Object.keys(fields).join('\n')); return; }
    const {read, write, validate, idle, nameOK} = require('./profile');
    const active = path.join(root, '.env');
    if (action === 'show' && args.length === 1) {
        if(require('../src/ui/terminal').tty()) { const v=require('./settingsVisual'); return v.browse('Settings',async()=>{const c=read(active);validate(c);return Object.entries(fields).map(([name,[key,fallback]])=>({name,value:c[key]??fallback,label:name+' = '+(c[key]??fallback)}));},async(row,rl)=>{await v.details('Setting',{Name:row.name,Current:row.value,Allowed:fields[row.name].slice(2).flat().join(' / ')},rl);const value=(await rl.question('New value (blank to cancel): ')).trim();if(value){validateValue(row.name,value);if(await v.confirm(rl))await main(['set',row.name,value]);}}); }
        const c = read(active); validate(c);
        console.log('Profile: ' + (c.RSS_PROFILE || 'main'));
        for (const [name, [key, fallback]] of Object.entries(fields)) console.log(`${name}: ${c[key] ?? fallback}`);
        console.log('download-directory: ' + (c.WORKER_DOWNLOAD_DIRECTORY ?? './downloads'));
        console.log('staging-directory: ' + (c.WORKER_STAGING_DIRECTORY ?? './downloads-staging'));
        return;
    }
    if (action !== 'set' || args.length !== 3) throw Error('Usage: config set NAME VALUE');
    const change = validateValue(name, value);
    const base = path.join(root, '.profiles'); fs.mkdirSync(base,{recursive:true,mode:0o700});
    const lock = path.join(base, 'change.lock');
    const fd = fs.openSync(lock,'wx');
    try {
        const c = read(active); validate(c);
        const profile = c.RSS_PROFILE || 'main';
        if (!nameOK(profile)) throw Error('Invalid active profile');
        await idle(c, async () => {
            const next = updateText(fs.readFileSync(active,'utf8'),change.key,change.value);
            const parsed = require('dotenv').parse(next);
            if (parsed[change.key] !== change.value || Object.keys(c).some(k => k !== change.key && parsed[k] !== c[k])) throw Error('Configuration preservation check failed');
            write(active,next);
        });
        console.log(`${profile}: ${name} = ${change.value}. Restart services to apply.`);
    } finally { fs.closeSync(fd); fs.unlinkSync(lock); }
}
if (require.main === module) main().catch(e => { console.error('Configuration operation failed:', e.code || e.message); process.exitCode=1; });
module.exports = { validateValue, updateText };
