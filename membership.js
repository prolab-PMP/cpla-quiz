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
  const access = require('./membership-access')(pool);
  const reports = require('./membership-reports')(pool, {site:'cpla'});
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
      ALTER TABLE wx_membership_requests ADD COLUMN IF NOT EXISTS provisioned_at TIMESTAMPTZ;
      ALTER TABLE wx_membership_requests ADD COLUMN IF NOT EXISTS access_until TIMESTAMPTZ;
      CREATE TABLE IF NOT EXISTS wx_membership_grants (
        sequence BIGSERIAL UNIQUE, id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES wx_membership_requests(id),
        user_id INTEGER NOT NULL REFERENCES users(id), purpose TEXT NOT NULL,
        before_state JSONB NOT NULL, after_state JSONB NOT NULL, delta_ms NUMERIC NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), revoked_at TIMESTAMPTZ,
        revoke_reason TEXT, revoked_by INTEGER
      );
      CREATE TABLE IF NOT EXISTS wx_membership_entitlement_state (
        user_id INTEGER PRIMARY KEY REFERENCES users(id), state JSONB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS wx_membership_reviews (
        id BIGSERIAL PRIMARY KEY, request_id TEXT NOT NULL REFERENCES wx_membership_requests(id),
        action TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', actor INTEGER,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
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
        AND NOT EXISTS (SELECT 1 FROM wx_membership_grants g WHERE g.user_id=u.id)
        AND NOT EXISTS (SELECT 1 FROM wx_membership_payments p WHERE p.user_id=u.id)
        AND NOT EXISTS (SELECT 1 FROM wx_membership_awards a WHERE a.kind='sns' AND a.source_user_id=u.id)
      ON CONFLICT DO NOTHING;
    `).then(async result => {
      // Bring saved, unreviewed purchase applications under the same policy.
      const pending=await pool.query("SELECT id FROM wx_membership_requests WHERE kind='purchase' AND status='pending' ORDER BY created_at,id");
      for (const item of pending.rows) {
        const c=await pool.connect();
        try {
          await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(682409)');
          const r=(await c.query('SELECT * FROM wx_membership_requests WHERE id=$1 FOR UPDATE',[item.id])).rows[0];
          await access.provision(c,r);await c.query('COMMIT');
        } catch(error) { await c.query('ROLLBACK');console.error('[MEMBERSHIP_BACKFILL]',item.id,error.message); }
        finally { c.release(); }
      }
      reports.start();return result;
    }).catch(error => { initialized = null; throw error; });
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
        pool.query('SELECT id, kind, details, status, email_sent, created_at, provisioned_at, access_until FROM wx_membership_requests WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20', [req.user.id]),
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
          const identifier=String(req.body.naverIdentifier ?? req.body.orderNumber ?? '').trim();
          if(identifier.length<2 || identifier.length>80 || /[\s\x00-\x1f\x7f]/.test(identifier)) return res.status(400).json({error:'전화번호 뒷자리 4자리, 네이버 아이디 또는 주문번호를 입력해 주세요.'});
          if(/^01[016789]-?\d{3,4}-?\d{4}$/.test(identifier)) return res.status(400).json({error:'전화번호는 뒷자리 4자리만 입력해 주세요.'});
          details.naverIdentifier=identifier;
          details.naverIdentifierType=/^\d{4}$/.test(identifier)?'phone_last4':/^\d{6,80}$/.test(identifier)?'order':'id';
          details.orderNumber=details.naverIdentifierType==='order'?identifier:'';
          reference=details.naverIdentifierType==='order'?identifier.toUpperCase():
            'NAVER-'+(details.naverIdentifierType==='phone_last4'?'PHONE:':'ID:')+identifier.toLowerCase();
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
      const c=await pool.connect();
      let request,duplicate=false;
      try {
        await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(682409)');
        const old=(await c.query('SELECT * FROM wx_membership_requests WHERE user_id=$1 AND kind=$2 AND reference=$3 FOR UPDATE',[req.user.id,kind,reference])).rows[0];
        // Rejected/revoked requests remain closed; a repeat cannot reactivate access.
        if (old) { request=old;duplicate=true; }
        else {
          const count=await c.query("SELECT COUNT(*)::integer AS count FROM wx_membership_requests WHERE user_id=$1 AND created_at>NOW()-INTERVAL '1 day'",[req.user.id]);
          if (count.rows[0].count>=5) throw Error('오늘 신청한 내역을 확인해 주세요. 추가 신청은 내일 가능합니다.');
          request=(await c.query(`INSERT INTO wx_membership_requests (id,user_id,kind,reference,details)
            VALUES ($1,$2,$3,$4,$5) RETURNING *`,[crypto.randomUUID(),req.user.id,kind,reference,details])).rows[0];
        }
        request=await access.provision(c,request);
        await c.query('COMMIT');
      } catch(error) {
        await c.query('ROLLBACK');return res.status(409).json({error:error.message});
      } finally { c.release(); }
      reports.changed();
      res.json({ok:true,id:request.id,duplicate,status:request.status,
        accessActive:['provisional','approved'].includes(request.status),accessUntil:request.access_until});
    } catch (error) { fail(res, error); }
  });
  app.get('/api/membership/admin', requireAuth, requireAdmin, async (req, res) => {
    try {
      await init();
      req.session.membershipCsrf ||= crypto.randomBytes(24).toString('hex');
      const result = await pool.query(`SELECT r.*,u.email,u.premium_until,u.is_premium FROM wx_membership_requests r
        JOIN users u ON u.id=r.user_id ORDER BY (r.status IN ('pending','provisional')) DESC,r.created_at DESC`);
      res.set('Cache-Control', 'no-store').json({ csrf: req.session.membershipCsrf, requests: result.rows });
    } catch (error) { fail(res, error); }
  });
  async function reviewRequest(req, res) {
    let connection;
    try {
      await init();
      if (!['approve', 'reject', 'flag', 'revoke'].includes(req.body.action)) return res.status(400).json({ error: '처리를 선택해 주세요.' });
      connection = await pool.connect();
      await connection.query('BEGIN');
      // Serialize approvals so referral caps and simultaneous extensions stay consistent.
      await connection.query('SELECT pg_advisory_xact_lock(682409)');
      const result = await connection.query('SELECT * FROM wx_membership_requests WHERE id=$1 FOR UPDATE', [req.params.id]);
      const request = result.rows[0];
      if (!request) throw new Error('신청 내역을 찾을 수 없습니다.');
      const action=req.body.action;
      const reason=String(req.body.reason||'').trim().slice(0,2000);
      if (action==='flag') {
        if (!reason) throw Error('구매 확인 결과를 입력해 주세요.');
        await connection.query("INSERT INTO wx_membership_reviews(request_id,action,note,actor) VALUES ($1,'flag',$2,$3)",[request.id,reason,req.user.id]);
        await connection.query("UPDATE wx_membership_requests SET details=details||jsonb_build_object('verificationNote',$2::text,'verificationCheckedAt',NOW()) WHERE id=$1",[request.id,reason]);
        await connection.query('COMMIT');reports.changed();return res.json({ok:true,accessPreserved:true});
      }
      if (action==='revoke') {
        if (request.status==='revoked') {await connection.query('ROLLBACK');return res.json({ok:true,alreadyProcessed:true});}
        if (!reason) throw Error('사용자의 취소 지시와 회수 사유를 입력해 주세요.');
        await access.revoke(connection,request,reason,req.user.id);
        await connection.query("UPDATE wx_membership_requests SET status='revoked',reviewed_at=NOW(),reviewed_by=$2,details=details||jsonb_build_object('revokeReason',$3::text) WHERE id=$1",[request.id,req.user.id,reason]);
        await connection.query("INSERT INTO wx_membership_reviews(request_id,action,note,actor) VALUES ($1,'revoke',$2,$3)",[request.id,reason,req.user.id]);
        await connection.query('COMMIT');reports.changed();return res.json({ok:true});
      }
      if (action==='reject' && request.provisioned_at) throw Error('구매 미확인은 메모로 기록해 주세요. 권한 회수는 취소 지시 후 회수 기능으로 처리합니다.');
      if (!['pending','provisional','review_required'].includes(request.status)) {
        await connection.query('ROLLBACK');
        return res.json({ ok: true, alreadyProcessed: true });
      }
      let referralGranted = false;
      const extend=(userId,months,purpose='bonus')=>access.extend(connection,userId,months,request.id,purpose);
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
          if(request.details.platform==='naver') {
            const verifiedOrder=String(req.body.verifiedOrderNumber || request.details.orderNumber || '').replace(/\s/g,'').toUpperCase();
            if(!/^[A-Z0-9-]{6,80}$/.test(verifiedOrder)) throw new Error('네이버 구매내역에서 확인한 실제 주문번호를 입력해 주세요.');
            paymentReference=verifiedOrder; // Keep compatibility with previously registered Naver orders.
            request.details.verifiedOrderNumber=verifiedOrder;
            await connection.query('UPDATE wx_membership_requests SET details=$2 WHERE id=$1',[request.id,request.details]);
          }
          const paidBefore = await connection.query('SELECT 1 FROM wx_membership_payments WHERE user_id=$1 LIMIT 1', [user.id]);
          const payment = await connection.query(`INSERT INTO wx_membership_payments(order_number,user_id,request_id)
            VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING order_number`, [paymentReference, user.id, request.id]);
          if (!payment.rowCount) throw new Error('이미 등록된 주문번호입니다. 구매처 주문내역을 확인해 주세요.');
          if (!request.provisioned_at) await extend(user.id, request.details.accessMonths === 12 ? 12 : 3,'purchase');
          const referrer = user.referrer_email || request.details.referrerEmail;
          if (!paidBefore.rowCount && referrer && referrer !== user.email) {
            const ref = await connection.query('SELECT id FROM users WHERE email=$1 FOR UPDATE', [referrer]);
            if (ref.rows[0]) {
              const count = await connection.query("SELECT COUNT(*)::integer AS count FROM wx_membership_awards WHERE kind='referral' AND recipient_id=$1", [ref.rows[0].id]);
              if (count.rows[0].count < 6) {
                const award = await connection.query("INSERT INTO wx_membership_awards(kind,source_user_id,recipient_id) VALUES ('referral',$1,$2) ON CONFLICT DO NOTHING RETURNING kind", [user.id, ref.rows[0].id]);
                if (award.rowCount) {
                  await extend(ref.rows[0].id, 1,'referral'); await extend(user.id, 1,'referral'); referralGranted = true;
                  await connection.query('UPDATE users SET referrer_email=$2 WHERE id=$1', [user.id, referrer]);
                }
              }
            }
          }
        } else {
          const award = await connection.query("INSERT INTO wx_membership_awards(kind,source_user_id,recipient_id) VALUES ('sns',$1,$1) ON CONFLICT DO NOTHING RETURNING kind", [user.id]);
          if (award.rowCount) await extend(user.id, 1,'sns');
        }
      }
      await connection.query('UPDATE wx_membership_requests SET status=$2,reviewed_at=NOW(),reviewed_by=$3 WHERE id=$1',
        [request.id, req.body.action === 'approve' ? 'approved' : 'rejected', req.user.id]);
      await connection.query('INSERT INTO wx_membership_reviews(request_id,action,note,actor) VALUES ($1,$2,$3,$4)',[request.id,action,reason,req.user.id]);
      await connection.query('COMMIT');reports.changed();
      res.json({ ok: true, referralGranted });
    } catch (error) {
      if (connection) await connection.query('ROLLBACK').catch(() => {});
      res.status(400).json({ error: error.message || '승인 처리에 실패했습니다.' });
    } finally { if (connection) connection.release(); }
  }
  app.post('/api/membership/admin/:id',requireAuth,requireAdmin,csrf,reviewRequest);
  void init().then(()=>require('./membership-review-batch')(pool,reviewRequest)).catch(() => {});
  return { init };
};
