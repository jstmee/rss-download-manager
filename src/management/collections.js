const repo = require('../database/repositories/collections');
const posts = require('../database/repositories/posts');
const pool = require('../database/pool');
const help = `Collections:
  collections [limit] [offset] | collection-info ID | collection-posts ID [limit] [offset]
  create-collection NAME | rename-collection ID NAME | collection-notes ID TEXT | collection-description ID TEXT
  assign-collection ID POST_ID [POST_ID ...] | remove-collection-posts ID POST_ID [POST_ID ...]
  membership-notes ID POST_ID TEXT | post-collections POST_ID | unassigned [limit] [offset]
  search-collections TEXT [limit] [offset] | collection-stats ID
  add-alias ID TEXT | aliases ID | remove-alias ID ALIAS_ID
  merge-collections SOURCE_ID TARGET_ID confirm | set-title POST_ID TITLE | reset-title POST_ID`;
const names = ['collections','collection-info','collection-posts','create-collection','rename-collection','collection-notes','collection-description','assign-collection','remove-collection-posts','membership-notes','post-collections','unassigned','search-collections','collection-stats','add-alias','aliases','remove-alias','merge-collections','set-title','reset-title'];
function text(value) { if(typeof value !== 'string' || !value.trim()) throw new Error('Nonempty text required.'); return value.trim(); }
async function required(result) { const value=await result; if(value===null || value===undefined || value===false) throw new Error('Record not found or no eligible record changed.'); return value; }
async function execute(command,args,db,id,pagination) {
    const tx=db===pool?null:db;
    const [a,b,c]=args;
    const n=args.length;
    if(command==='collections') return repo.listCollections(pagination(args),db);
    if(command==='unassigned') return repo.listUnassignedPosts(pagination(args),db);
    if(command==='search-collections' && n>=1) return repo.searchCollections(text(a),pagination(args.slice(1)),db);
    if(command==='create-collection' && n===1) return repo.createCollection({name:text(a)},db);
    if(command==='rename-collection' && n===2) return required(repo.renameCollection(id(a),text(b),db));
    if(command==='collection-notes' && n===2) return required(repo.updateCollectionDetails(id(a),{notes:b},db));
    if(command==='collection-description' && n===2) return required(repo.updateCollectionDetails(id(a),{description:b},db));
    if(command==='assign-collection' && n>=2 && n<=1001) return repo.assignPostsToCollection(id(a),args.slice(1).map(id),tx);
    if(command==='remove-collection-posts' && n>=2 && n<=1001) return repo.removePostsFromCollection(id(a),args.slice(1).map(id),tx);
    if(command==='membership-notes' && n===3) return required(repo.updateMembershipNotes(id(a),id(b),c,tx));
    if(command==='add-alias' && n===2) return repo.addCollectionAlias(id(a),text(b),tx);
    if(command==='remove-alias' && n===2) return required(repo.removeCollectionAlias(id(a),id(b),tx));
    if(command==='merge-collections' && n===3 && c==='confirm') return repo.mergeCollections(id(a),id(b),tx);
    if(command==='set-title' && n===2) return required(posts.setCustomTitle(id(a),text(b),db));
    if(command==='reset-title' && n===1) return required(posts.setCustomTitle(id(a),null,db));
    if(command==='post-collections' && n===1) { await required(posts.getPostById(id(a),db)); return repo.listPostCollections(a,db); }
    if(command==='collection-posts' && n>=1) { await required(repo.getCollectionById(id(a),db)); return repo.listCollectionPosts(a,pagination(args.slice(1)),db); }
    if(['collection-info','collection-stats','aliases'].includes(command) && n===1) {
        const collection=await required(repo.getCollectionById(id(a),db));
        if(command==='collection-stats') return repo.getCollectionStats(a,db);
        if(command==='aliases') return repo.listCollectionAliases(a,db);
        return {collection,stats:await repo.getCollectionStats(a,db),aliases:await repo.listCollectionAliases(a,db)};
    }
    throw new Error(help);
}
module.exports={names,help,execute};
