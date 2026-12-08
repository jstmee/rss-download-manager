const {withTransaction}=require('../database/transaction');
const history=require('../database/repositories/history');
const links=require('../database/repositories/links');
const {getEligibleAutomaticLinks,planDownloadJob}=require('../database/services/downloadJobPlanner');

async function restorePost(postId,db=null){
    if(!db) return withTransaction(client=>restorePost(postId,client));
    const post=await history.restoreIgnoredPost(postId,db);
    if(!post) return null;
    // Restoring a post alone must not override an existing permanent failure.
    const previousEligibleLinks=await getEligibleAutomaticLinks(postId,db);
    await planDownloadJob({post,previousEligibleLinks},db);
    return post;
}
async function restoreLink(linkId,db=null){
    if(!db) return withTransaction(client=>restoreLink(linkId,client));
    const locked=await db.query('SELECT p.* FROM posts p JOIN post_links l ON l.post_id=p.id WHERE l.id=$1 FOR UPDATE OF p',[linkId]);
    const post=locked.rows[0];
    if(!post) return null;
    const previousEligibleLinks=await getEligibleAutomaticLinks(post.id,db);
    const link=await links.restoreLink(linkId,db);
    if(link && post.status==='pending') await planDownloadJob({post,previousEligibleLinks},db);
    return link;
}
module.exports={restorePost,restoreLink};
