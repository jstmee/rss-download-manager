const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const readline = require('node:readline/promises');
const { Writable } = require('node:stream');
const { ident, encode, read, write, connect, validate, migrate, idle } = require('./profile');
const root = path.resolve(__dirname, '..');
const base = path.join(root, '.profiles');
const active = path.join(root, '.env');
const provisionFile = path.join(base, 'provision.env');
const { installationNames } = require('./installationNames');
const secret = () => randomBytes(32).toString('hex');
function literal(value) { return "'" + value.replaceAll("'", "''") + "'"; }
async function main() {
    if (!process.stdin.isTTY) throw Error('Run setup in an interactive terminal');
    fs.mkdirSync(base, { recursive: true, mode: 0o700 });
    const lock = path.join(base, 'change.lock');
    const fd = fs.openSync(lock, 'wx');
    let muted = false;
    const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk); callback(); } });
    const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
    const ask = async (label, fallback) => (await rl.question(`${label} [${fallback}]: `)).trim() || fallback;
    let admin;
    try {
        if (fs.existsSync(provisionFile)) throw Error('Provisioning already configured; use profile create');
        const existing = fs.existsSync(active);
        const names = installationNames();
        const config = existing ? read(active) : {
            PGHOST: await ask('PostgreSQL host', 'localhost'),
            PGPORT: await ask('PostgreSQL port', '5432'),
            PGDATABASE: names.database, PGUSER: names.role, PGPASSWORD: secret(),
            RSS_PROFILE: 'main', WORKER_MACHINE_ID: 'main-local',
            WORKER_DOWNLOAD_DIRECTORY: './downloads', WORKER_STAGING_DIRECTORY: './downloads-staging',
            WORKER_DOWNLOAD_MODE: 'manual', WORKER_DOWNLOAD_DELAY_SECONDS: '60'
        };
        validate(config);
        if ((config.RSS_PROFILE || 'main') !== 'main') throw Error('Switch to main before setup');
        if (!/^[a-z_][a-z0-9_]{0,62}$/.test(config.PGUSER)) throw Error('Unsupported application role name');
        if (existing) await idle(config, async () => {});
        const user = await ask('PostgreSQL administrator', 'postgres');
        process.stdout.write('Administrator password (hidden): '); muted = true;
        let password;
        try { password = await rl.question(''); } finally { muted = false; process.stdout.write('\n'); }
        admin = await connect({ ...config, PGUSER: user, PGPASSWORD: password }, 'postgres');
        const role = 'rss_provision_' + randomBytes(6).toString('hex');
        const provision = { PGHOST: config.PGHOST, PGPORT: config.PGPORT, PGUSER: role, PGPASSWORD: secret() };
        await admin.query('BEGIN');
        try {
            if (!existing) await admin.query(`CREATE ROLE ${ident(config.PGUSER)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${literal(config.PGPASSWORD)}`);
            await admin.query(`CREATE ROLE ${ident(role)} LOGIN NOSUPERUSER CREATEDB NOCREATEROLE PASSWORD ${literal(provision.PGPASSWORD)}`);
            await admin.query(`GRANT ${ident(config.PGUSER)} TO ${ident(role)}`);
            await admin.query('COMMIT');
        } catch (error) { await admin.query('ROLLBACK'); throw error; }
        if (!existing) {
            await admin.query(`CREATE DATABASE ${ident(config.PGDATABASE)} OWNER ${ident(config.PGUSER)} ENCODING 'UTF8'`);
            await admin.query(`REVOKE CONNECT ON DATABASE ${ident(config.PGDATABASE)} FROM PUBLIC`);
            migrate(config);
            await require('./defaultHosts').registerDefaultHosts(config);
            for (const dir of [config.WORKER_DOWNLOAD_DIRECTORY, config.WORKER_STAGING_DIRECTORY]) fs.mkdirSync(path.resolve(root, dir), { recursive: true });
            write(active, encode(config));
        }
        write(provisionFile, encode(provision));
        console.log('Setup complete. Run npm run profile -- list');
    } finally { rl.close(); if (admin) await admin.end(); fs.closeSync(fd); fs.unlinkSync(lock); }
}
if (require.main === module) main().catch(error => { console.error('Setup failed:', error.code || error.message); process.exitCode = 1; });
module.exports = { literal };
