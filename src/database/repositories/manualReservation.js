async function setManualReservation(postId, reserved, db = null) {
    if (!db) return require('../transaction').withTransaction(client => setManualReservation(postId, reserved, client));
    const post = (await db.query('SELECT status FROM posts WHERE id=$1 FOR UPDATE', [postId])).rows[0];
    if (!post || post.status !== 'pending') throw Error('Post no longer pending');
    if ((await db.query("SELECT id FROM download_jobs WHERE post_id=$1 AND status='downloading'", [postId])).rowCount) throw Error('Automatic download active');
    return (await db.query('UPDATE posts SET manual_reserved_at=CASE WHEN $2::boolean THEN coalesce(manual_reserved_at,clock_timestamp()) ELSE NULL END WHERE id=$1 RETURNING *', [postId,reserved])).rows[0];
}
module.exports = {setManualReservation};
