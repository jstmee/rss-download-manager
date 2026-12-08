const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

const idPattern = /^backup-\d{8}T\d{9}Z-[a-f0-9-]{36}$/;
async function digest(file) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
}
function runUtility(program, args, env) {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, { env, shell: false, stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });
        child.once('error', () => reject(new Error(`${program} could not start`)));
        child.once('close', code => code === 0 ? resolve() : reject(new Error(`${program} failed (exit ${code})`)));
    });
}
function createBackupManager({ root, env, run = runUtility }) {
    root = path.resolve(root);
    async function regular(file) {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.size === 0) throw new Error('Invalid backup file');
        return stat;
    }
    async function read(id) {
        if (!idPattern.test(id)) throw new Error('Invalid backup ID');
        const directory = path.join(root, id);
        if (!(await fs.lstat(directory)).isDirectory()) throw new Error('Invalid backup directory');
        const metadataPath = path.join(directory, 'metadata.json');
        await regular(metadataPath);
        const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'));
        if (metadata.version !== 1 || metadata.id !== id || metadata.database !== env.PGDATABASE || !Number.isSafeInteger(metadata.size) || metadata.size <= 0 || !/^[a-f0-9]{64}$/.test(metadata.sha256)) throw new Error('Invalid backup metadata');
        return { metadata, file: path.join(directory, 'database.dump') };
    }
    async function verify(id) {
        const { metadata, file } = await read(id);
        if ((await regular(file)).size !== metadata.size || await digest(file) !== metadata.sha256) throw new Error('Backup checksum or size mismatch');
        await run('pg_restore', ['--exit-on-error', '--file', process.platform === 'win32' ? 'NUL' : '/dev/null', file], env);
        return metadata;
    }
    async function locked(operation) {
        await fs.mkdir(root, { recursive: true });
        const lock = path.join(root, ".backup-lock");
        try { await fs.mkdir(lock); } catch (error) {
            if (error.code === "EEXIST") throw new Error("Backup directory is locked; check for running backup commands");
            throw error;
        }
        try { return await operation(); } finally { await fs.rmdir(lock); }
    }
    async function createUnlocked() {
        await fs.mkdir(root, { recursive: true });
        const createdAt = new Date().toISOString();
        const id = `backup-${createdAt.replace(/[-:.]/g, '')}-${randomUUID()}`;
        const temporary = await fs.mkdtemp(path.join(root, '.incomplete-'));
        try {
            const file = path.join(temporary, 'database.dump');
            await run('pg_dump', ['--no-password', '--host', env.PGHOST, '--port', env.PGPORT, '--username', env.PGUSER, '--dbname', env.PGDATABASE, '--format=custom', '--file', file], env);
            const size = (await regular(file)).size;
            await run('pg_restore', ['--exit-on-error', '--file', process.platform === 'win32' ? 'NUL' : '/dev/null', file], env);
            const metadata = { version: 1, id, database: env.PGDATABASE, createdAt, size, sha256: await digest(file) };
            await fs.writeFile(path.join(temporary, 'metadata.json'), JSON.stringify(metadata, null, 2), { flag: 'wx' });
            await fs.rename(temporary, path.join(root, id));
            return metadata;
        } catch (error) {
            await fs.rm(temporary, { recursive: true, force: true });
            throw error;
        }
    }
    async function list() {
        const entries = await fs.readdir(root, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
        const results = [];
        for (const entry of entries.filter(e => e.isDirectory() && idPattern.test(e.name)).sort((a,b) => b.name.localeCompare(a.name))) {
            try { results.push((await read(entry.name)).metadata); }
            catch { results.push({ id: entry.name, status: 'invalid metadata' }); }
        }
        return results;
    }
    async function restore(id, target) {
        // Only explicitly named, pre-created recovery databases are allowed.
        if (!/^rss_download_manager_recovery(?:_[a-z0-9_]+)?$/.test(target) || target === env.PGDATABASE) throw new Error('Invalid recovery database');
        const metadata = await verify(id);
        const { file } = await read(id);
        // No --clean or --create: existing objects must never be overwritten.
        await run('pg_restore', ['--no-password', '--host', env.PGHOST, '--port', env.PGPORT, '--username', env.PGUSER, '--dbname', target, '--exit-on-error', '--single-transaction', file], { ...env, PGDATABASE: target });
        return { ...metadata, restoredTo: target };
    }
    async function pruneUnlocked({ keep = 7, apply = false } = {}) {
        if (!Number.isSafeInteger(keep) || keep < 1) throw new Error('Invalid retention count');
        const entries = await list();
        const valid = [];
        for (const entry of entries) {
            if (entry.status) continue;
            try { valid.push(await verify(entry.id)); } catch { /* preserve invalid backups */ }
        }
        const candidates = valid.slice(keep).map(entry => entry.id);
        if (apply) for (const id of candidates) {
            const directory = path.join(root, id);
            const names = (await fs.readdir(directory)).sort();
            if (names.join(',') !== 'database.dump,metadata.json') throw new Error('Unexpected backup directory contents');
            await fs.unlink(path.join(directory, 'database.dump'));
            await fs.unlink(path.join(directory, 'metadata.json'));
            await fs.rmdir(directory);
        }
        return { keep, apply, candidates };
    }
    return { create: () => locked(createUnlocked), list, verify: id => locked(() => verify(id)), restore: (id,target) => locked(() => restore(id,target)), prune: options => locked(() => pruneUnlocked(options)) };
}
module.exports = { createBackupManager };
