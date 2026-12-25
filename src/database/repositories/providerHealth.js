// Caller holds the job lock before taking the host lock. Never lock jobs from here.
const temporary = new Set(['NETWORK_ERROR','SERVER_ERROR','REQUEST_TIMEOUT','ECONNRESET','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','ETIMEDOUT','ENETUNREACH','ENETDOWN','EHOSTUNREACH','EHOSTDOWN','EPIPE','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT']);
const immediate = new Set(['BROWSER_START_FAILED','UNSAFE_DOWNLOAD_DESTINATION','AUTHENTICATION_REQUIRED']);
function decide(state, failure, trial) {
    if (!failure) return {state:'closed', failures:0, cooldown:300, delay:0, reason:null};
    const code = failure.errorCode;
    if (['FILE_GONE','FILE_NOT_FOUND','BROWSER_TIMEOUT','BROWSER_RESOLUTION_FAILED','UNKNOWN_ERROR','PILOT_DOWNLOAD_FAILED'].includes(code)) return trial ? {state:'closed', failures:0, cooldown:300, delay:0, reason:null} : null;
    if (immediate.has(code)) return {state:'paused', failures:state.circuit_failures, cooldown:state.circuit_cooldown, delay:0, reason:code};
    const qualifies = temporary.has(code) || code==='RATE_LIMITED';
    if (!qualifies && !trial) return null;
    const failures = Math.min(2147483647,state.circuit_failures + (qualifies?1:0));
    const cooldown = trial && qualifies ? Math.min(1800,state.circuit_cooldown*2) : state.circuit_cooldown;
    const open = trial || failures>=3 || code==='RATE_LIMITED';
    return {state:open?'open':'closed', failures, cooldown, delay:open?Math.max(cooldown*1000,failure.retryAfterMs||0):0, reason:code};
}
async function lockHost(db, hostId) {
    return (await db.query('SELECT * FROM hosts WHERE id=$1 FOR UPDATE',[hostId])).rows[0];
}
async function reserveTrial(db, hostId, token) {
    const h=await lockHost(db,hostId);
    if (!h || !h.enabled || !h.automatic_download_enabled || h.circuit_state==='paused') return false;
    if (h.circuit_state==='closed') return true;
    const eligible=await db.query(`SELECT 1 FROM hosts h WHERE id=$1 AND ((circuit_state='open' AND circuit_until<=clock_timestamp()) OR (circuit_state='half_open' AND NOT EXISTS (SELECT 1 FROM download_jobs j WHERE j.claim_token=h.circuit_trial AND j.status='downloading' AND j.lease_expires_at>clock_timestamp())))`,[hostId]);
    if (!eligible.rowCount) return false;
    await db.query(`UPDATE hosts SET circuit_state='half_open',circuit_until=NULL,circuit_trial=$2 WHERE id=$1`,[hostId,token]);
    return true;
}
async function reportOutcome(db, job, failure) {
    const h=await lockHost(db,job.host_id);
    if (!h || ['paused','open'].includes(h.circuit_state)) return;
    const trial=h.circuit_state==='half_open';
    if (trial && h.circuit_trial!==job.claim_token) return;
    const next=decide(h,failure,trial);
    if (!next) return;
    await db.query(`UPDATE hosts SET circuit_state=$2,circuit_failures=$3,circuit_cooldown=$4,circuit_until=CASE WHEN $2='open' THEN clock_timestamp()+$5::bigint*interval '1 millisecond' ELSE NULL END,circuit_trial=NULL,circuit_reason=$6 WHERE id=$1`,[job.host_id,next.state,next.failures,next.cooldown,next.delay,next.reason]);
}
async function setPaused(db,code,paused) {
    const h=(await db.query('SELECT * FROM hosts WHERE code=$1 FOR UPDATE',[code])).rows[0];
    if (!h) throw new Error('Provider not found.');
    if (!paused && (await db.query("SELECT 1 FROM download_jobs WHERE host_id=$1 AND status='downloading' AND lease_expires_at>clock_timestamp() LIMIT 1",[h.id])).rowCount) throw new Error('Wait for active provider jobs to finish before resuming.');
    // Resume into a single trial, not an unrestricted queue.
    return (await db.query(`UPDATE hosts SET circuit_state=$2,circuit_until=CASE WHEN $2='open' THEN clock_timestamp() ELSE NULL END,circuit_trial=NULL,circuit_reason=$3 WHERE id=$1 RETURNING code,circuit_state,circuit_until`,[h.id,paused?'paused':'open',paused?'MANUAL_PAUSE':'MANUAL_RESUME'])).rows[0];
}
module.exports={decide,reserveTrial,reportOutcome,setPaused};
