'use strict';

// Every entitlement change is recorded separately so cancelling one application
// cannot remove a later, unrelated extension. All callers hold advisory lock 682409.
const state = u => ({isPremium:!!u.is_premium, until:u.premium_until ? new Date(u.premium_until).toISOString() : null, start:u.validity_start ? new Date(u.validity_start).toISOString() : null});
const same = (a,b) => a.isPremium===b.isPremium && a.until===b.until && a.start===b.start;
module.exports = function access(pool) {
  async function extend(c, userId, months, requestId, purpose) {
    const u = (await c.query('SELECT * FROM users WHERE id=$1 FOR UPDATE',[userId])).rows[0];
    if (!u) throw Error('회원 정보를 찾을 수 없습니다.');
    const before=state(u);
    // The annual term starts at registration, even during the seven-day trial.
    // Keep the untouched trial in before_state in case an order is revoked.
    const replaceTrial = purpose==='purchase' && before.isPremium && before.start && before.until &&
      new Date(before.until)-new Date(before.start)<=8*86400000;
    const row=(await c.query(`UPDATE users SET premium_until=CASE
      WHEN is_premium=TRUE AND premium_until IS NULL THEN NULL
      ELSE (CASE WHEN $3::boolean THEN NOW() ELSE GREATEST(COALESCE(premium_until,NOW()),NOW()) END) + ($2::text || ' months')::interval END,
      is_premium=TRUE,validity_start=NULL WHERE id=$1 RETURNING *,
      EXTRACT(EPOCH FROM NOW())*1000 AS grant_now_ms`,[userId,months,replaceTrial])).rows[0];
    const after=state(row);
    // An expired subscription starts from today; revocation removes only the
    // added subscription, restoring an existing unexpired subscription exactly.
    const delta=after.until ? new Date(after.until).getTime()-Math.max(!replaceTrial && before.until ? new Date(before.until).getTime() : 0,Number(row.grant_now_ms)) : 0;
    await c.query(`INSERT INTO wx_membership_grants(id,request_id,user_id,purpose,before_state,after_state,delta_ms)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`,[require('crypto').randomUUID(),requestId,userId,purpose,before,after,Math.max(0,delta)]);
    await c.query(`INSERT INTO wx_membership_entitlement_state(user_id,state) VALUES ($1,$2)
      ON CONFLICT(user_id) DO UPDATE SET state=EXCLUDED.state`,[userId,after]);
    return after;
  }
  async function provision(c, r) {
    if (r.kind!=='purchase' || r.provisioned_at || !['pending','provisional'].includes(r.status)) return r;
    // A different order can be recorded after the outstanding application has
    // been checked. Repeated unverified submissions must never stack years.
    const outstanding=await c.query(`SELECT id FROM wx_membership_requests WHERE user_id=$1
      AND kind='purchase' AND status='provisional' AND id<>$2 LIMIT 1`,[r.user_id,r.id]);
    if (outstanding.rowCount) {
      await c.query(`UPDATE wx_membership_requests SET status='duplicate',
        details=details||jsonb_build_object('duplicateOf',$2::text) WHERE id=$1`,[r.id,outstanding.rows[0].id]);
      return {...r,status:'duplicate',details:{...r.details,duplicateOf:outstanding.rows[0].id}};
    }
    const revoked=await c.query("SELECT id FROM wx_membership_requests WHERE user_id=$1 AND kind='purchase' AND status='revoked' LIMIT 1",[r.user_id]);
    if(revoked.rowCount){
      await c.query("UPDATE wx_membership_requests SET status='review_required' WHERE id=$1",[r.id]);
      return {...r,status:'review_required'};
    }
    const after=await extend(c,r.user_id,12,r.id,'purchase');
    await c.query(`UPDATE wx_membership_requests SET status='provisional',provisioned_at=NOW(),access_until=$2 WHERE id=$1`,[r.id,after.until]);
    return {...r,status:'provisional',provisioned_at:new Date().toISOString(),access_until:after.until};
  }
  async function revoke(c,r,reason,actor) {
    const grants=(await c.query(`SELECT * FROM wx_membership_grants WHERE request_id=$1 AND revoked_at IS NULL
      ORDER BY sequence DESC FOR UPDATE`,[r.id])).rows;
    if (!grants.length) throw Error('권한 부여 이력이 없습니다. 회원 관리에서 이용기간을 확인해 주세요.');
    for (const g of grants) {
      const u=(await c.query('SELECT * FROM users WHERE id=$1 FOR UPDATE',[g.user_id])).rows[0];
      const expected=(await c.query('SELECT state FROM wx_membership_entitlement_state WHERE user_id=$1 FOR UPDATE',[g.user_id])).rows[0];
      const current=state(u);
      if (!expected || !same(current,expected.state)) throw Error('이용기간이 별도로 변경됐습니다. 회원 관리에서 확인한 뒤 처리해 주세요.');
      let next=current;
      if (!same(g.before_state,g.after_state)) {
        if (same(current,g.after_state)) next=g.before_state;
        else if (current.until && Number(g.delta_ms)>0) {
          const until=new Date(new Date(current.until).getTime()-Number(g.delta_ms));
          next={isPremium:until.getTime()>Date.now(),until:until.toISOString(),start:null};
        } else throw Error('이용기간 변경 이력을 확인해야 합니다. 자동 회수를 중단했습니다.');
      }
      await c.query('UPDATE users SET is_premium=$2,premium_until=$3,validity_start=$4 WHERE id=$1',[g.user_id,next.isPremium,next.until,next.start]);
      await c.query('UPDATE wx_membership_entitlement_state SET state=$2 WHERE user_id=$1',[g.user_id,next]);
      await c.query('UPDATE wx_membership_grants SET revoked_at=NOW(),revoke_reason=$2,revoked_by=$3 WHERE id=$1',[g.id,reason,actor]);
    }
  }
  return {extend,provision,revoke};
};
