const { pool, verifyTestDatabase, createFixture, isolatedTest } = require('./helpers');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const feeds = require('../../src/database/repositories/feeds');
const posts = require('../../src/database/repositories/posts');
const { createDownloadJob, claimNextDownloadJob } = require('../../src/database/repositories/downloads');

before(verifyTestDatabase);
after(() => pool.end());

test('Eligible jobs are claimed oldest first across feeds, not discovery order', () => isolatedTest(async db => {
    const f = await createFixture(db);
    const second = await feeds.upsertFeed({ websiteId: f.website.id, code: 'second', url: `https://${f.suffix}.example/rss2` }, db);
    async function add(id, day, feedId) {
        const { post } = await posts.upsertPost({ ...f.postData, feedId, externalPostId: id, uniqueId: `${f.suffix}-${id}`, url: `https://${f.suffix}.example/topic/${id}`, publishedAt: `2025-12-${day}T00:00:00Z` }, db);
        return (await createDownloadJob({ postId: post.id, hostId: f.host.id }, db)).job;
    }
    const a = await add('20001', '05', f.feed.id);
    const b = await add('20002', '01', second.id);
    const c = await add('20003', '03', f.feed.id);
    const d = await add('20004', '07', second.id);
    const delayed = await add('20005', '01', f.feed.id);
    await db.query("UPDATE download_jobs SET status='failed', retry_mode='automatic', next_retry_at=clock_timestamp()+interval '1 day' WHERE id=$1", [delayed.id]);
    const permanent = await add('20006', '01', second.id);
    await db.query("UPDATE download_jobs SET status='failed', retry_mode='manual', next_retry_at=NULL WHERE id=$1", [permanent.id]);
    for (const expected of [b,c,a,d]) {
        const claimed = await claimNextDownloadJob('ordering-test', {}, db);
        assert.equal(claimed?.id, expected.id);
    }
    assert.equal(await claimNextDownloadJob('ordering-test', {}, db), null);
}));
