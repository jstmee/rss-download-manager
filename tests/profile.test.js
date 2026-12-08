const test=require('node:test'); const assert=require('node:assert/strict'); const {nameOK,ident,encode}=require('../scripts/profile');
test('profile names reject path traversal and SQL syntax',()=>{for(const n of ['../main','a/b','a_b','x;drop','Main',''])assert.equal(nameOK(n),false);assert.equal(nameOK('fresh-start'),true);});
test('SQL identifiers escape quotes',()=>assert.equal(ident('a"b'),'"a""b"'));
test('configuration rejects multiline injection',()=>{assert.throws(()=>encode({PGPASSWORD:'x\nPGDATABASE=other'}));assert.equal(encode({PGDATABASE:'rss_profile_test'}),"PGDATABASE='rss_profile_test'\n");});
