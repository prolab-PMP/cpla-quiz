'use strict';

module.exports = function membershipNotifications(pool, options = {}) {
  const endpoint = process.env.MEMBERSHIP_MAIL_URL;
  const token = process.env.MEMBERSHIP_MAIL_TOKEN;
  const site = options.site || (process.env.PRIMARY_HOST || '').split('.')[0];
  let timer;
  let running = false;
  const allowed = new Set(['safety','health','cpla','appraiser','tax','welfare','realtor','house','fire']);
  function configured() {
    return process.env.MEMBERSHIP_MAIL_ENABLED === 'true' && !!pool && !!endpoint && !!token && allowed.has(site);
  }
  function description(request) {
    const d = request.details || {};
    if (request.kind === 'sns') return 'SNS 게시글 ' + (d.snsUrl || '');
    return [
      '신청 이용권 ' + (d.accessMonths === 12 ? '1년' : '3개월'),
      '구매처 ' + (d.platform === 'kmong' ? '크몽' : '네이버'),
      ...(d.platform === 'kmong' ? ['크몽 아이디 ' + (d.kmongId || '')] : []),
      '주문번호 ' + (d.orderNumber || '크몽 아이디로 확인 요청'),
      '추천인 ' + (d.referrerEmail || '없음')
    ].join('\n');
  }
  async function send(id) {
    if (!configured()) return false;
    try {
      const claimed = await pool.query(`UPDATE wx_membership_requests
        SET email_attempts=email_attempts+1,email_last_attempt=NOW()
        WHERE id=$1 AND status='pending' AND email_sent=FALSE
          AND (email_last_attempt IS NULL OR email_last_attempt<NOW()-INTERVAL '2 minutes')
        RETURNING *`, [id]);
      if (!claimed.rows[0]) {
        const saved = await pool.query('SELECT email_sent FROM wx_membership_requests WHERE id=$1', [id]);
        return !!saved.rows[0]?.email_sent;
      }
      const request = claimed.rows[0];
      const users = await pool.query('SELECT email FROM users WHERE id=$1', [request.user_id]);
      const email = users.rows[0]?.email;
      if (!email) throw new Error('request_user_missing');
      const response = await fetch(endpoint, {
        method:'POST',
        headers:{'Content-Type':'application/json',Authorization:'Bearer ' + token},
        body:JSON.stringify({site,kind:request.kind,id:request.id,email,details:description(request)}),
        signal:AbortSignal.timeout(20000),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error('relay_unavailable');
      await pool.query('UPDATE wx_membership_requests SET email_sent=TRUE WHERE id=$1', [id]);
      return true;
    } catch (error) {
      console.error('[MEMBERSHIP_MAIL]', error.name === 'TimeoutError' ? 'timeout' : 'delivery_pending');
      return false;
    }
  }
  async function drain() {
    if (running || !configured()) return;
    running = true;
    try {
      const pending = await pool.query(`SELECT id FROM wx_membership_requests
        WHERE status='pending' AND email_sent=FALSE AND email_attempts<100
          AND (email_last_attempt IS NULL OR email_last_attempt<NOW()-INTERVAL '2 minutes')
        ORDER BY created_at LIMIT 5`);
      for (const request of pending.rows) await send(request.id);
    } catch { console.error('[MEMBERSHIP_MAIL]', 'queue_pending'); }
    finally { running = false; }
  }
  function start() {
    if (timer || !configured()) return;
    timer = setInterval(drain, 60000);
    timer.unref();
    void drain();
  }
  return {send,start};
};
