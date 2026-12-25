const test = require('node:test');
const assert = require('node:assert/strict');
const { installationNames, profileDatabase } = require('../scripts/installationNames');
test('installation and profile names are distinct and valid PostgreSQL identifiers', () => {
    const names = new Set();
    for (let i=0;i<100;i++) {
        const {database,role}=installationNames();
        for(const n of [database,role,profileDatabase('a'.repeat(30))]) {
            assert.match(n,/^[a-z_][a-z0-9_]{0,62}$/);
            assert.ok(!names.has(n)); names.add(n);
        }
    }
    assert.throws(()=>profileDatabase('../bad'));
});
test('folder naming does not require legacy config',()=>{
    const {generateFolderName}=require('../src/folders');
    assert.equal(generateFolderName({website:'example',feedCode:'news',postId:'123',title:'Sample title'}),'example_news_123_Sample');
});
test('default hosts have unique domains and only Cloudfam automatic',()=>{
    const {hosts}=require('../scripts/defaultHosts');
    assert.equal(hosts.length,7);
    const domains=hosts.flatMap(h=>h.domains);
    assert.equal(new Set(domains).size,domains.length);
    assert.deepEqual(hosts.filter(h=>h.automaticDownloadEnabled).map(h=>h.code),['cloudfam']);
});
