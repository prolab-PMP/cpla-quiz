'use strict';

const crypto = require('crypto');
const path = require('path');

module.exports = function membership(app, options) {
  const { requireAuth, requireAdmin, db } = options;
  const pool = options.pool || (process.env.DATABASE_URL ? new (require('pg').Pool)({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }, max: 2,
  }) : null);
  const notifications = require('./membership-notifications')(pool, {site:'cpla'});
  let initialized;
  function init() {
    if (!pool) return Promise.reject(new Error('신청 저장소를 연결하지 못했습니다. 이메일로 문의해 주세요.'));
    if (!initialized) initialized = pool.query(`
      CREATE TABLE IF NOT EXISTS wx_membership_requests (
        id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, reference TEXT NOT NULL, details JSONB NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', email_sent BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), reviewed_at TIMESTAMPTZ,
        reviewed_by INTEGER, UNIQUE (user_id, kind, reference)
      );
      ALTER TABLE wx_membership_requests ADD COLUMN IF NOT EXISTS email_attempts INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE wx_membership_requests ADD COLUMN IF NOT EXISTS email_last_attempt TIMESTAMPTZ;
      CREATE TABLE IF NOT EXISTS wx_membership_payments (
        order_number TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
        request_id TEXT UNIQUE NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS wx_membership_awards (
        kind TEXT NOT NULL, source_user_id INTEGER NOT NULL,
        recipient_id INTEGER NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (kind, source_user_id)
      );
      INSERT INTO wx_membership_payments(order_number,user_id,request_id)
      SELECT 'LEGACY-USER-' || u.id,u.id,'legacy-user-' || u.id FROM users u
      WHERE u.is_premium=TRUE
        AND (u.validity_start IS NULL OR u.premium_until IS NULL OR u.premium_until-u.validity_start>INTERVAL '8.5 days')
        AND NOT EXISTS (SELECT 1 FROM wx_membership_payments p WHERE p.user_id=u.id)
        AND NOT EXISTS (SELECT 1 FROM wx_membership_awards a WHERE a.kind='sns' AND a.source_user_id=u.id)
      ON CONFLICT DO NOTHING;
    `).then(result => { notifications.start(); return result; }).catch(error => { initialized = null; throw error; });
    return initialized;
  }
  function csrf(req, res, next) {
    if (!req.session.membershipCsrf || req.get('X-Membership-CSRF') !== req.session.membershipCsrf) {
      return res.status(403).json({ error: '화면을 새로고침한 뒤 다시 신청해 주세요.' });
    }
    next();
  }
  function fail(res, error) {
    console.error('[MEMBERSHIP]', error.message);
    res.status(503).json({ error: '신청 처리 중 연결이 끊겼습니다. 잠시 후 다시 시도해 주세요.' });
  }
  app.get('/membership/client.js', (req, res) => res.type('js').sendFile(path.join(__dirname, 'membership-client.js')));
  app.get('/membership/style.css', (req, res) => res.type('css').sendFile(path.join(__dirname, 'membership.css')));
  app.get('/membership-admin', requireAuth, requireAdmin, (req, res) => res.sendFile(path.join(__dirname, 'membership-admin.html')));
  app.get('/api/membership', requireAuth, async (req, res) => {
    try {
      await init();
      req.session.membershipCsrf ||= crypto.randomBytes(24).toString('hex');
      const [requests, awards] = await Promise.all([
        pool.query('SELECT id, kind, details, status, email_sent, created_at FROM wx_membership_requests WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20', [req.user.id]),
        pool.query("SELECT COUNT(*)::integer AS count FROM wx_membership_awards WHERE kind='referral' AND recipient_id=$1", [req.user.id]),
      ]);
      res.set('Cache-Control', 'no-store').json({ email: req.user.email, referrerEmail: req.user.referrer_email || '',
        csrf: req.session.membershipCsrf, referralCount: awards.rows[0].count, requests: requests.rows });
    } catch (error) { fail(res, error); }
  });
  app.post('/api/membership/requests', requireAuth, csrf, async (req, res) => {
    try {
      await init();
      const kind = req.body.kind;
      if (!['purchase', 'sns'].includes(kind)) return res.status(400).json({ error: '신청 종류를 확인해 주세요.' });
      const details = {};
      let reference;
      if (kind === 'purchase') {
        details.platform = req.body.platform || 'kmong';
        details.accessMonths = 12;
        if (!['naver', 'kmong'].includes(details.platform)) return res.status(400).json({ error: '구매처를 선택해 주세요.' });
        details.orderNumber = String(req.body.orderNumber || '').replace(/\s/g, '');
        details.kmongId = String(req.body.kmongId || '').trim();
        const validOrder = /^[a-zA-Z0-9-]{6,80}$/;
        if (details.platform === 'kmong') {
          if (details.kmongId.length < 2 || details.kmongId.length > 80 || /[\x00-\x1f\x7f]/.test(details.kmongId)) return res.status(400).json({ error: '구매할 때 사용한 크몽 아이디를 입력해 주세요.' });
          if (details.orderNumber && !validOrder.test(details.orderNumber)) return res.status(400).json({ error: '크몽 주문번호를 확인하거나 비워두세요.' });
          reference = 'KMONG-' + (details.orderNumber ? 'ORDER:' + details.orderNumber.toUpperCase() : 'ID:' + details.kmongId.toLowerCase());
        } else {
          details.kmongId = '';
          if (!validOrder.test(details.orderNumber)) return res.status(400).json({ error: '구매처의 주문번호를 입력해 주세요.' });
          reference = details.orderNumber.toUpperCase();
        }
        details.referrerEmail = String(req.user.referrer_email || req.body.referrerEmail || '').trim().toLowerCase();
        if (details.referrerEmail === req.user.email) return res.status(400).json({ error: '추천인은 다른 회원의 이메일을 입력해 주세요.' });
        if (details.referrerEmail && !(await db.getUserByEmail(details.referrerEmail))) return res.status(400).json({ error: '추천인이 이 사이트에 가입돼 있는지 확인해 주세요.' });
      } else {
        let url;
        try { url = new URL(String(req.body.snsUrl || '').trim()); } catch { /* Show the same validation message below. */ }
        if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.href.length > 1500) {
          return res.status(400).json({ error: '다른 사람이 열어볼 수 있는 SNS 게시글 주소를 입력해 주세요.' });
        }
        details.snsUrl = url.href;
        reference = 'sns';
      }
      const existing = await pool.query('SELECT * FROM wx_membership_requests WHERE user_id=$1 AND kind=$2 AND reference=$3', [req.user.id, kind, reference]);
      const old = existing.rows[0];
      if (old && old.status !== 'rejected') {
        const emailSent = old.email_sent || (old.status === 'pending' && await notifications.send(old.id));
        return res.json({ok:true,duplicate:true,emailSent:!!emailSent,emailQueued:!emailSent,id:old.id,status:old.status});
      }
      const count = await pool.query("SELECT COUNT(*)::integer AS count FROM wx_membership_requests WHERE user_id=$1 AND created_at>NOW()-INTERVAL '1 day'", [req.user.id]);
      if (count.rows[0].count >= 5) return res.status(429).json({ error: '오늘 신청한 내역을 확인해 주세요. 추가 신청은 내일 가능합니다.' });
      const result = await pool.query(`INSERT INTO wx_membership_requests (id,user_id,kind,reference,details)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_id,kind,reference) DO UPDATE
        SET details=EXCLUDED.details,status='pending',email_sent=FALSE,reviewed_at=NULL
        WHERE wx_membership_requests.status='rejected' RETURNING *`,
      [crypto.randomUUID(), req.user.id, kind, reference, details]);
      if (!result.rows[0]) return res.json({ ok: true, duplicate: true });
      const request = result.rows[0];
      const emailSent = await notifications.send(request.id);
      res.json({ok:true,id:request.id,emailSent,emailQueued:!emailSent});
    } catch (error) { fail(res, error); }
  });
  app.get('/api/membership/admin', requireAuth, requireAdmin, async (req, res) => {
    try {
      await init();
      req.session.membershipCsrf ||= crypto.randomBytes(24).toString('hex');
      const result = await pool.query(`SELECT r.*,u.email FROM wx_membership_requests r
        JOIN users u ON u.id=r.user_id ORDER BY (r.status='pending') DESC,r.created_at DESC LIMIT 300`);
      res.set('Cache-Control', 'no-store').json({ csrf: req.session.membershipCsrf, requests: result.rows });
    } catch (error) { fail(res, error); }
  });
  app.post('/api/membership/admin/:id', requireAuth, requireAdmin, csrf, async (req, res) => {
    let connection;
    try {
      await init();
      if (!['approve', 'reject'].includes(req.body.action)) return res.status(400).json({ error: '처리를 선택해 주세요.' });
      connection = await pool.connect();
      await connection.query('BEGIN');
      // Serialize approvals so referral caps and simultaneous extensions stay consistent.
      await connection.query('SELECT pg_advisory_xact_lock(682409)');
      const result = await connection.query('SELECT * FROM wx_membership_requests WHERE id=$1 FOR UPDATE', [req.params.id]);
      const request = result.rows[0];
      if (!request) throw new Error('신청 내역을 찾을 수 없습니다.');
      if (request.status !== 'pending') {
        await connection.query('ROLLBACK');
        return res.json({ ok: true, alreadyProcessed: true });
      }
      let referralGranted = false;
      async function extend(userId, months) {
        await connection.query(`UPDATE users SET premium_until=CASE
          WHEN is_premium=TRUE AND premium_until IS NULL THEN NULL
          ELSE GREATEST(COALESCE(premium_until,NOW()),NOW()) + ($2::text || ' months')::interval END,
          is_premium=TRUE,validity_start=NULL WHERE id=$1`, [userId, months]);
      }
      if (req.body.action === 'approve') {
        const userResult = await connection.query('SELECT * FROM users WHERE id=$1 FOR UPDATE', [request.user_id]);
        const user = userResult.rows[0];
        if (request.kind === 'purchase') {
          let paymentReference = request.reference;
          if (request.details.platform === 'kmong') {
            const verifiedOrder = String(req.body.verifiedOrderNumber || '').replace(/\s/g, '').toUpperCase();
            if (!/^[A-Z0-9-]{6,80}$/.test(verifiedOrder)) throw new Error('크몽 구매내역에서 확인한 실제 주문번호를 입력해 주세요.');
            paymentReference = 'KMONG:' + verifiedOrder;
            request.details.verifiedOrderNumber = verifiedOrder;
            await connection.query('UPDATE wx_membership_requests SET details=$2 WHERE id=$1', [request.id, request.details]);
          }
          const paidBefore = await connection.query('SELECT 1 FROM wx_membership_payments WHERE user_id=$1 LIMIT 1', [user.id]);
          const payment = await connection.query(`INSERT INTO wx_membership_payments(order_number,user_id,request_id)
            VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING order_number`, [paymentReference, user.id, request.id]);
          if (!payment.rowCount) throw new Error('이미 등록된 주문번호입니다. 구매처 주문내역을 확인해 주세요.');
          await extend(user.id, request.details.accessMonths === 12 ? 12 : 3);
          const referrer = user.referrer_email || request.details.referrerEmail;
          if (!paidBefore.rowCount && referrer && referrer !== user.email) {
            const ref = await connection.query('SELECT id FROM users WHERE email=$1 FOR UPDATE', [referrer]);
            if (ref.rows[0]) {
              const count = await connection.query("SELECT COUNT(*)::integer AS count FROM wx_membership_awards WHERE kind='referral' AND recipient_id=$1", [ref.rows[0].id]);
              if (count.rows[0].count < 6) {
                const award = await connection.query("INSERT INTO wx_membership_awards(kind,source_user_id,recipient_id) VALUES ('referral',$1,$2) ON CONFLICT DO NOTHING RETURNING kind", [user.id, ref.rows[0].id]);
                if (award.rowCount) {
                  await extend(ref.rows[0].id, 1); await extend(user.id, 1); referralGranted = true;
                  await connection.query('UPDATE users SET referrer_email=$2 WHERE id=$1', [user.id, referrer]);
                }
              }
            }
          }
        } else {
          const award = await connection.query("INSERT INTO wx_membership_awards(kind,source_user_id,recipient_id) VALUES ('sns',$1,$1) ON CONFLICT DO NOTHING RETURNING kind", [user.id]);
          if (award.rowCount) await extend(user.id, 1);
        }
      }
      await connection.query('UPDATE wx_membership_requests SET status=$2,reviewed_at=NOW(),reviewed_by=$3 WHERE id=$1',
        [request.id, req.body.action === 'approve' ? 'approved' : 'rejected', req.user.id]);
      await connection.query('COMMIT');
      res.json({ ok: true, referralGranted });
    } catch (error) {
      if (connection) await connection.query('ROLLBACK').catch(() => {});
      res.status(400).json({ error: error.message || '승인 처리에 실패했습니다.' });
    } finally { if (connection) connection.release(); }
  });
  void init().catch(() => {});
  return { init };
};

