const path = require('node:path');
const { createInterface } = require('node:readline/promises');

function locateFile(filePath, locations) {
    if (!path.isAbsolute(filePath)) throw new Error('Enter an absolute file path.');
    const matches = locations.map(location => ({ location, relative: path.relative(path.resolve(location.root_path), filePath) }))
        .filter(({ relative }) => relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
        .sort((a,b) => b.location.root_path.length - a.location.root_path.length);
    if (!matches.length) throw new Error('File is outside registered local storage. Register its storage or copy it into managed downloads first.');
    return { storageId: String(matches[0].location.id), relativePath: matches[0].relative.split(path.sep).join('/') };
}
async function interactiveImport(postRef, db, { ask, print = console.log, run, resolvePost } = {}) {
    if (!postRef) throw new Error('Usage: import-file POST');
    if (!ask) {
        if (!process.stdin.isTTY) throw new Error('Interactive import requires a terminal.');
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try { return await interactiveImport(postRef, db, { ask: q => rl.question(q), print, run, resolvePost }); }
        finally { rl.close(); }
    }
    run ??= require('./importFile').run;
    const postId = /^[1-9]\d*$/.test(postRef) ? postRef : (await (resolvePost ?? require("./identifiers").resolvePost)(postRef, db)).id;
    const { rows: files } = await db.query(`SELECT df.id, df.file_name, df.status, df.expected_bytes, df.downloaded_bytes
        FROM download_files df JOIN download_jobs j ON j.id=df.job_id JOIN posts p ON p.id=j.post_id
        WHERE p.id=$1 AND p.status='pending' AND j.status IN ('queued','partial','failed','interrupted')
        AND df.status IN ('pending','partial','failed','interrupted') AND df.file_name IS NOT NULL AND df.expected_bytes>0 ORDER BY df.id`, [postId]);
    if (!files.length) throw new Error('No replaceable files with known filename and size. Stop the worker first.');
    files.forEach((f,i) => print(`${i+1}. ${f.file_name} | ${f.status} | ${f.downloaded_bytes}/${f.expected_bytes} bytes`));
    const selection = (await ask('Select file number (Enter to cancel): ')).trim();
    if (!selection) return 'Import cancelled.';
    if (!/^[1-9]\d*$/.test(selection) || !files[Number(selection)-1]) throw new Error('Invalid selection.');
    const file = files[Number(selection)-1];
    const filePath = (await ask('Absolute path of manually downloaded file: ')).trim().replace(/^"(.*)"$/, '$1');
    const { rows: locations } = await db.query(`SELECT id,root_path FROM storage_locations WHERE enabled AND machine_id=$1 AND purpose IN ('downloads','general')`, [process.env.WORKER_MACHINE_ID]);
    const { storageId, relativePath } = locateFile(filePath, locations);
    const args = [String(postId), String(file.id), storageId, relativePath];
    const preview = await run(args, db);
    print(`Verified: ${preview.fileName} | ${preview.size} bytes\nSHA256: ${preview.sha256}\nFile stays at its current location.`);
    if ((await ask('Register replacement and requeue job? [y/N]: ')).trim().toLowerCase() !== 'y') return 'Import cancelled.';
    return run([...args,'confirm'], db);
}
module.exports = { interactiveImport, locateFile };
