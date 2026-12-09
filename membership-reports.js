'use strict';
// Private operational exports are available through the authenticated Railway
// log connector. No customer data or reporting credentials are exposed publicly.
module.exports=function reports(pool,{site}) {
  let started=false,timer,changing=false;
  async function emit() {
    if (changing) return;
    changing=true;
    try {
      const result=await pool.query(`SELECT r.id,r.user_id,u.email,r.kind,r.status,r.created_at,
        r.provisioned_at,r.access_until,r.reviewed_at,r.details->>'platform' AS platform,
        r.details->>'kmongId' AS kmong_id,r.details->>'naverIdentifier' AS naver_identifier,
        r.details->>'naverIdentifierType' AS naver_identifier_type,r.details->>'orderNumber' AS order_number,
        r.details->>'verifiedOrderNumber' AS verified_order_number,
        r.details->>'verificationNote' AS verification_note,
        r.details->>'verificationCheckedAt' AS verification_checked_at,
        r.details->>'revokeReason' AS revoke_reason,u.is_premium,u.premium_until
        FROM wx_membership_requests r JOIN users u ON u.id=r.user_id
        WHERE r.kind='purchase' ORDER BY r.created_at,r.id`);
      const run=require('crypto').randomUUID(),at=new Date().toISOString(),rows=result.rows;
      const pages=Math.ceil(rows.length/10);
      for(let page=0;page<pages;page++) console.log('[MEMBERSHIP_REPORT]',JSON.stringify({schema:1,site,run,at,page,pages,total:rows.length,rows:rows.slice(page*10,page*10+10)}));
      console.log('[MEMBERSHIP_REPORT]',JSON.stringify({schema:1,site,run,at,complete:true,pages,total:rows.length}));
    } catch(error) {console.error('[MEMBERSHIP_REPORT_ERROR]',site,error.message);}
    finally {changing=false;}
  }
  function changed() {
    clearTimeout(timer);timer=setTimeout(()=>void emit(),1500);timer.unref?.();
  }
  function start() {
    if(started)return;started=true;void emit();
    // 04:50 Asia/Seoul = 19:50 UTC. Also export after every application/review.
    const now=new Date(),next=new Date(now);next.setUTCHours(19,50,0,0);
    if(next<=now)next.setUTCDate(next.getUTCDate()+1);
    const first=setTimeout(()=>{void emit();const daily=setInterval(()=>void emit(),86400000);daily.unref?.();},next-now);
    first.unref?.();
  }
  return {start,changed,emit};
};
