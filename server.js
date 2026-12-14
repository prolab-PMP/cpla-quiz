/**
 * 산업안전지도사 1차 기출문제 사이트 서버 (v2: 회원/관리자/접근제어)
 *
 * 환경변수:
 *   PORT                 (기본 3000)
 *   DATABASE_URL         Postgres (Railway 자동 주입). 없으면 로컬 SQLite 사용
 *   SESSION_SECRET       express-session 비밀 (없으면 기본값 경고)
 *   ADMIN_EMAIL          관리자로 지정할 이메일 (회원가입 시 자동 관리자)
 *   SITE_NAME            이메일 본문에 쓰는 사이트 이름 (기본: 공인노무사 문제풀이)
 *   SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS  메일 발송용 (없으면 로그만)
 *   NOTIFY_EMAIL         신규가입 알림 수신 이메일 (기본 songdoinfo@naver.com)
 */
const express = require('express');
const session = require('express-session');
const path = require('path');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const crypto = require('crypto');
// #6/#11: security middleware. helmet sets common headers; rate-limit caps quiz API.
let helmet = null, rateLimit = null;
try { helmet = require('helmet'); } catch (e) { console.warn('[SEC] helmet not installed; skipping'); }
try { rateLimit = require('express-rate-limit'); } catch (e) { console.warn('[SEC] express-rate-limit not installed; skipping'); }

const IS_PRODUCTION = process.env.NODE_ENV === 'production' || !!process.env.RAILWAY_ENVIRONMENT;

// #7: SESSION_SECRET fail-fast in production
if (IS_PRODUCTION && !process.env.SESSION_SECRET) {
  throw new Error('SECURITY: SESSION_SECRET environment variable is required in production. ' +
    'Set it in Railway env vars (use a 32+ char random string).');
}
const SESSION_SECRET_VALUE = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const app = express();
const PORT = process.env.PORT || 3000;
const SITE_NAME = process.env.SITE_NAME || '공인노무사 문제풀이';
const NOTIFY_EMAIL = process.env.NOTIFY_EMAIL || 'songdoinfo@naver.com';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'songdoinfo@naver.com').toLowerCase();

// #6: helmet for default secure headers (CSP disabled to avoid breaking AdSense / inline JS).
if (helmet) {
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
}

// ─── 커스텀 도메인: *.up.railway.app → cpla.wayexam.com 301 redirect ───
const PRIMARY_HOST = process.env.PRIMARY_HOST || 'cpla.wayexam.com';
app.set('trust proxy', 1);
app.use((req, res, next) => {
  const host = (req.headers.host || '').toLowerCase();
  if (
    host &&
    host !== PRIMARY_HOST.toLowerCase() &&
    !host.startsWith('localhost') &&
    !host.startsWith('127.')
  ) {
    return res.redirect(301, 'https://' + PRIMARY_HOST + req.originalUrl);
  }
  next();
});

// ─── DB 어댑터 (SQLite 로컬 / Postgres Railway) ────────────────
const usePg = !!process.env.DATABASE_URL;
let db;
if (usePg) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  db = {
    async init() {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          is_admin BOOLEAN DEFAULT FALSE,
          is_premium BOOLEAN DEFAULT FALSE,
          premium_until TIMESTAMP NULL,
          validity_start TIMESTAMP NULL,
          referrer_email TEXT NULL,
          created_at TIMESTAMP DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS sessions (
          sid TEXT PRIMARY KEY,
          sess JSONB NOT NULL,
          expire TIMESTAMP NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_expire ON sessions (expire);
        CREATE TABLE IF NOT EXISTS attempts (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          problem_key TEXT NOT NULL,
          answer SMALLINT,
          correct BOOLEAN,
          ts BIGINT,
          PRIMARY KEY (user_id, problem_key)
        );
        CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts (user_id);
        CREATE TABLE IF NOT EXISTS bookmarks (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          problem_key TEXT NOT NULL,
          ts BIGINT,
          PRIMARY KEY (user_id, problem_key)
        );
        CREATE INDEX IF NOT EXISTS idx_bookmarks_user ON bookmarks (user_id);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS referrer_email TEXT;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS validity_start TIMESTAMP NULL;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_note TEXT DEFAULT '';
        CREATE TABLE IF NOT EXISTS resumes (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          snapshot JSONB,
          saved_at BIGINT
        );
      `);
    },
    async getUserByEmail(email) {
      const r = await pool.query('SELECT * FROM users WHERE email=$1', [email]);
      return r.rows[0] || null;
    },
    async getUserById(id) {
      const r = await pool.query('SELECT * FROM users WHERE id=$1', [id]);
      return r.rows[0] || null;
    },
    async createUser({ email, password_hash, is_admin, referrer_email }) {
      const now = new Date();
      const r = await pool.query(
        `INSERT INTO users (email, password_hash, is_admin, referrer_email,
                            is_premium, premium_until, validity_start)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [email, password_hash, !!is_admin, referrer_email || null, true, new Date(now.getTime()+7*86400000), now]
      );
      return r.rows[0];
    },
    async listUsers() {
      const r = await pool.query('SELECT id, email, is_admin, is_premium, premium_until, validity_start, referrer_email, admin_note, created_at FROM users ORDER BY created_at DESC');
      return r.rows;
    },
    async updateUserAccess(id, { is_premium, premium_until, validity_start }) {
      // validity_start: undefined → 변경 없음, null → trial 표식 제거 (paid 전환), Date → 갱신
      if (validity_start !== undefined) {
        await pool.query(
          'UPDATE users SET is_premium=$1, premium_until=$2, validity_start=$3 WHERE id=$4',
          [!!is_premium, premium_until, validity_start, id]
        );
      } else {
        await pool.query(
          'UPDATE users SET is_premium=$1, premium_until=$2 WHERE id=$3',
          [!!is_premium, premium_until, id]
        );
      }
    },
    async updateUserAdminNote(id, note) {
      await pool.query('UPDATE users SET admin_note=$1 WHERE id=$2', [String(note || '').slice(0, 1000), id]);
    },
    async updateUserAdmin(id, is_admin) {
      await pool.query('UPDATE users SET is_admin=$1 WHERE id=$2', [!!is_admin, id]);
    },
    async deleteUser(id) {
      await pool.query('DELETE FROM users WHERE id=$1', [id]);
    },
    // ---- 학습 기록 (attempts/bookmarks/resume) ----
    async getUserState(userId) {
      const [att, bks, res] = await Promise.all([
        pool.query('SELECT problem_key, answer, correct, ts FROM attempts WHERE user_id=$1', [userId]),
        pool.query('SELECT problem_key, ts FROM bookmarks WHERE user_id=$1', [userId]),
        pool.query('SELECT snapshot FROM resumes WHERE user_id=$1', [userId]),
      ]);
      const attempts = {};
      att.rows.forEach(r => attempts[r.problem_key] = { answer: r.answer, correct: r.correct, ts: Number(r.ts) });
      const bookmarks = {};
      bks.rows.forEach(r => bookmarks[r.problem_key] = Number(r.ts));
      return { attempts, bookmarks, resume: res.rows[0]?.snapshot || null };
    },
    async saveAttempt(userId, { key, answer, correct, ts }) {
      await pool.query(
        `INSERT INTO attempts (user_id, problem_key, answer, correct, ts)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (user_id, problem_key) DO UPDATE SET
           answer=EXCLUDED.answer, correct=EXCLUDED.correct, ts=EXCLUDED.ts`,
        [userId, key, answer, correct, ts]
      );
    },
    async deleteAttempt(userId, key) {
      await pool.query('DELETE FROM attempts WHERE user_id=$1 AND problem_key=$2', [userId, key]);
    },
    async setBookmark(userId, key, on) {
      if (on) {
        await pool.query(
          `INSERT INTO bookmarks (user_id, problem_key, ts) VALUES ($1,$2,$3)
           ON CONFLICT (user_id, problem_key) DO UPDATE SET ts=EXCLUDED.ts`,
          [userId, key, Date.now()]
        );
      } else {
        await pool.query('DELETE FROM bookmarks WHERE user_id=$1 AND problem_key=$2', [userId, key]);
      }
    },
    async saveResume(userId, snapshot) {
      await pool.query(
        `INSERT INTO resumes (user_id, snapshot, saved_at) VALUES ($1,$2,$3)
         ON CONFLICT (user_id) DO UPDATE SET snapshot=EXCLUDED.snapshot, saved_at=EXCLUDED.saved_at`,
        [userId, snapshot, Date.now()]
      );
    },
    async clearResume(userId) {
      await pool.query('DELETE FROM resumes WHERE user_id=$1', [userId]);
    },
    async resetUserState(userId) {
      await pool.query('DELETE FROM attempts WHERE user_id=$1', [userId]);
      await pool.query('DELETE FROM bookmarks WHERE user_id=$1', [userId]);
      await pool.query('DELETE FROM resumes WHERE user_id=$1', [userId]);
    },
  };
} else {
  // 로컬 개발용 JSON 파일 스토어 (데이터 영속성 낮음 — Railway 배포 시 DATABASE_URL 필수)
  const jsonPath = path.join(__dirname, 'data', 'users.json');
  let store = { users: [], nextId: 1 };
  try {
    if (fs.existsSync(jsonPath)) store = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  } catch (e) { console.warn('[DB] users.json 읽기 실패', e.message); }
  const save = () => {
    try { fs.mkdirSync(path.dirname(jsonPath), { recursive: true }); fs.writeFileSync(jsonPath, JSON.stringify(store, null, 2)); }
    catch (e) { console.warn('[DB] users.json 저장 실패', e.message); }
  };
  store.state = store.state || {}; // { userId: { attempts, bookmarks, resume } }
  const getState = (userId) => {
    if (!store.state[userId]) store.state[userId] = { attempts:{}, bookmarks:{}, resume:null };
    return store.state[userId];
  };
  db = {
    async init() { /* JSON: 이미 로드됨 */ },
    async getUserByEmail(email) { return store.users.find(u => u.email === email) || null; },
    async getUserById(id) { return store.users.find(u => u.id === id) || null; },
    async createUser({ email, password_hash, is_admin, referrer_email }) {
      const now = new Date();
      const u = {
        id: store.nextId++, email, password_hash,
        is_admin: !!is_admin,
        is_premium: true,
        premium_until: new Date(now.getTime()+7*86400000).toISOString(),
        validity_start: now.toISOString(),
        referrer_email: referrer_email || null,
        admin_note: '',
        created_at: now.toISOString(),
      };
      store.users.push(u); save();
      return u;
    },
    async listUsers() { return store.users.slice().sort((a,b) => b.created_at.localeCompare(a.created_at)); },
    async updateUserAccess(id, { is_premium, premium_until, validity_start }) {
      const u = store.users.find(u => u.id === id);
      if (u) {
        u.is_premium = !!is_premium;
        u.premium_until = premium_until;
        if (validity_start !== undefined) u.validity_start = validity_start;
        save();
      }
    },
    async updateUserAdminNote(id, note) {
      const u = store.users.find(u => u.id === id);
      if (u) { u.admin_note = String(note || '').slice(0, 1000); save(); }
    },
    async deleteUser(id) {
      store.users = store.users.filter(u => u.id !== id);
      delete store.state[id];
      save();
    },
    async getUserState(userId) {
      const s = getState(userId);
      return { attempts: { ...s.attempts }, bookmarks: { ...s.bookmarks }, resume: s.resume };
    },
    async saveAttempt(userId, { key, answer, correct, ts }) {
      const s = getState(userId);
      s.attempts[key] = { answer, correct, ts };
      save();
    },
    async deleteAttempt(userId, key) {
      const s = getState(userId);
      delete s.attempts[key];
      save();
    },
    async setBookmark(userId, key, on) {
      const s = getState(userId);
      if (on) s.bookmarks[key] = Date.now();
      else delete s.bookmarks[key];
      save();
    },
    async saveResume(userId, snapshot) {
      const s = getState(userId);
      s.resume = snapshot;
      save();
    },
    async clearResume(userId) {
      const s = getState(userId);
      s.resume = null;
      save();
    },
    async resetUserState(userId) {
      store.state[userId] = { attempts:{}, bookmarks:{}, resume:null };
      save();
    },
  };
}

// ─── 세션 ─────────────────────────────────────────────────────
const sessionOpts = {
  secret: SESSION_SECRET_VALUE,
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 30 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PRODUCTION, // #6: HTTPS-only in production
  },
};
if (usePg) {
  try {
    const pgSession = require('connect-pg-simple')(session);
    const { Pool } = require('pg');
    sessionOpts.store = new pgSession({
      pool: new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false },
      }),
      tableName: 'sessions',
      createTableIfMissing: true,
    });
  } catch (e) { console.warn('[SESSION] pg store init failed, falling back to memory', e.message); }
}
app.use(session(sessionOpts));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ─── 이메일 (nodemailer) ───────────────────────────────────────
let mailer = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  const nodemailer = require('nodemailer');
  mailer = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}
async function sendSignupNotification(email) {
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  const body = `${SITE_NAME} 사이트 아이디 ${email} ${now.getMonth()+1}월${now.getDate()}일 가입`;
  if (!mailer) { console.log('[MAIL][stub]', NOTIFY_EMAIL, body); return; }
  try {
    await mailer.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: NOTIFY_EMAIL,
      subject: `[${SITE_NAME}] 신규 가입: ${email}`,
      text: body,
    });
  } catch (e) { console.warn('[MAIL] send failed:', e.message); }
}

// ─── 미들웨어: 인증 정보 ────────────────────────────────────────
app.use(async (req, res, next) => {
  req.user = null;
  if (req.session?.userId) {
    try {
      const u = await db.getUserById(req.session.userId);
      if (u) {
        // ADMIN_EMAIL 이면 자동 승격 (가입 시 누락된 경우 보완 — idempotent)
        if ((u.email||'').toLowerCase() === ADMIN_EMAIL && !u.is_admin) {
          try { await db.updateUserAdmin(u.id, true); u.is_admin = true; console.log('[AUTH] admin auto-promoted:', u.email); }
          catch (e) { console.warn('[AUTH] admin promote failed:', e.message); }
        }
        const now = new Date();
        const isPremiumActive = u.is_premium && (!u.premium_until || new Date(u.premium_until) > now);
        // Trial detection: is_premium + validity_start present + total premium duration ≤ 8 days
        let isTrial = false, trialDaysRemaining = 0;
        if (isPremiumActive && u.validity_start && u.premium_until) {
          const start = new Date(u.validity_start);
          const end = new Date(u.premium_until);
          const durationDays = (end - start) / 86400000;
          if (durationDays <= 8.5) {
            isTrial = true;
            trialDaysRemaining = Math.max(0, Math.ceil((end - now) / 86400000));
          }
        }
        req.user = { ...u, isPremiumActive, isTrial, trialDaysRemaining };
      }
    } catch (e) { console.warn('[AUTH]', e.message); }
  }
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '로그인이 필요합니다.' });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.user?.is_admin) return res.status(403).json({ error: '관리자만 접근할 수 있습니다.' });
  next();
}

// 홈 테마 (관리자 선택)
try { require('./sitetheme')(app, { requireAuth, requireAdmin, rootDir: __dirname }); } catch (e) { console.warn('[THEME] load failed', e.message); }

const membership = require('./membership')(app, { requireAuth, requireAdmin, db, site: SITE_NAME, host: PRIMARY_HOST });

// ─── 인증 API ──────────────────────────────────────────────────
app.post('/api/signup', async (req, res) => {
  try {
    const { email, password, referrer_email } = req.body;
    const em = String(email || '').trim().toLowerCase();
    const refRaw = String(referrer_email || '').trim().toLowerCase();
    if (!em.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)) return res.status(400).json({ error: '이메일 형식이 올바르지 않습니다.' });
    if (String(password || '').length < 4) return res.status(400).json({ error: '비밀번호는 최소 4자 이상이어야 합니다.' });
    const exists = await db.getUserByEmail(em);
    if (exists) return res.status(400).json({ error: '이미 가입된 이메일입니다.' });
    const hash = bcrypt.hashSync(String(password), 10);
    const isAdmin = em === ADMIN_EMAIL;
    let validRef = null;
    if (refRaw && refRaw.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/) && refRaw !== em) {
      const refUser = await db.getUserByEmail(refRaw);
      if (refUser) validRef = refUser.email;
    }
    const u = await db.createUser({ email: em, password_hash: hash, is_admin: isAdmin, referrer_email: validRef });
    req.session.userId = u.id;
    sendSignupNotification(em).catch(()=>{});
    res.json({ ok: true, user: { email: u.email, is_admin: !!u.is_admin, isPremiumActive: true, isTrial: !u.is_admin, trialDaysRemaining: u.is_admin ? 0 : 7 } });
  } catch (e) { console.error(e); res.status(500).json({ error: '가입 중 오류가 발생했습니다.' }); }
});

app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const em = String(email || '').trim().toLowerCase();
    const u = await db.getUserByEmail(em);
    if (!u || !bcrypt.compareSync(String(password || ''), u.password_hash)) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 일치하지 않습니다.' });
    }
    req.session.userId = u.id;
    const now = new Date();
    const isPremiumActive = u.is_premium && (!u.premium_until || new Date(u.premium_until) > now);
    let isTrial = false, trialDaysRemaining = 0;
    if (isPremiumActive && u.validity_start && u.premium_until) {
      const start = new Date(u.validity_start);
      const end = new Date(u.premium_until);
      if ((end - start) / 86400000 <= 8.5) {
        isTrial = true;
        trialDaysRemaining = Math.max(0, Math.ceil((end - now) / 86400000));
      }
    }
    res.json({ ok: true, user: { email: u.email, is_admin: !!u.is_admin, isPremiumActive, isTrial, trialDaysRemaining } });
  } catch (e) { console.error(e); res.status(500).json({ error: '로그인 중 오류가 발생했습니다.' }); }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/me', (req, res) => {
  res.set('Cache-Control','private, no-store');
  if (!req.user) return res.json({ user: null });
  res.json({ user: { email: req.user.email, is_admin: !!req.user.is_admin, isPremiumActive: req.user.isPremiumActive, isTrial: !!req.user.isTrial, trialDaysRemaining: req.user.trialDaysRemaining || 0, premium_until: req.user.premium_until, validity_start: req.user.validity_start } });
});

// ─── Google AdSense ───────────────────────────────────────────
const ADSENSE_PUBLISHER_ID = process.env.ADSENSE_PUBLISHER_ID || '';
const ADSENSE_SLOT_INLINE = process.env.ADSENSE_SLOT_INLINE || '';
const ADSENSE_SLOT_RESULT = process.env.ADSENSE_SLOT_RESULT || '';

app.get('/ads.txt', (req, res) => {
  if (!ADSENSE_PUBLISHER_ID) return res.status(404).send('Not Found');
  const pubId = ADSENSE_PUBLISHER_ID.startsWith('ca-pub-')
    ? ADSENSE_PUBLISHER_ID.replace('ca-pub-', 'pub-')
    : ADSENSE_PUBLISHER_ID;
  res.type('text/plain').send(`google.com, ${pubId}, DIRECT, f08c47fec0942fa0\n`);
});

app.get('/api/ads-config', (req, res) => {
  // 관리자 / Premium 사용자는 광고 X
  if (req.user && (req.user.is_admin || req.user.isPremiumActive)) {
    return res.json({ publisher: '', slotInline: '', slotResult: '' });
  }
  res.json({
    publisher: ADSENSE_PUBLISHER_ID,
    slotInline: ADSENSE_SLOT_INLINE,
    slotResult: ADSENSE_SLOT_RESULT,
  });
});

// 진단 엔드포인트: DB 연결 상태 확인 (계정 영속성 진단용)
app.get('/api/health', async (req, res) => {
  try {
    const userCount = usePg
      ? parseInt((await require('pg').Pool ? null : null) || '0', 10) // placeholder
      : null;
    // 단순 유저 수 조회로 DB 접근 테스트
    const users = await db.listUsers();
    res.json({
      status: 'ok',
      db: usePg ? 'postgres' : 'json-file (data/users.json — 배포 시 초기화됨!)',
      userCount: users.length,
      deployedAt: process.env.RAILWAY_DEPLOYMENT_ID || 'local',
      sessionStore: usePg ? 'postgres (persistent)' : 'memory (재시작시 초기화)',
      warning: usePg ? null : '⚠ Postgres 미사용 — DATABASE_URL 환경변수 확인 필요',
    });
  } catch (e) { res.status(500).json({ status: 'error', error: e.message, db: usePg ? 'postgres' : 'json' }); }
});

// ─── 학습 기록 동기화 API (로그인 사용자) ─────────────────────
// #11: rate-limit /api/state/* to throttle macro/scraper attempts.
if (rateLimit) {
  const stateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120, // 120 req/min per IP — generous for normal quiz use
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' },
  });
  app.use('/api/state', stateLimiter);
}

app.get('/api/state', requireAuth, async (req, res) => {
  try {
    const state = await db.getUserState(req.user.id);
    res.json(state);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/state/attempt', requireAuth, async (req, res) => {
  try {
    const { key, answer, correct, ts } = req.body;
    if (!key) return res.status(400).json({ error: 'key required' });
    await db.saveAttempt(req.user.id, { key, answer: answer || 0, correct: !!correct, ts: ts || Date.now() });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/state/attempt/:key', requireAuth, async (req, res) => {
  try {
    await db.deleteAttempt(req.user.id, req.params.key);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/state/bookmark', requireAuth, async (req, res) => {
  try {
    const { key, on } = req.body;
    if (!key) return res.status(400).json({ error: 'key required' });
    await db.setBookmark(req.user.id, key, !!on);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/state/resume', requireAuth, async (req, res) => {
  try {
    await db.saveResume(req.user.id, req.body.snapshot);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/state/resume', requireAuth, async (req, res) => {
  try {
    await db.clearResume(req.user.id);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/state/reset', requireAuth, async (req, res) => {
  try {
    await db.resetUserState(req.user.id);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── 관리자 API ────────────────────────────────────────────────
app.get('/api/admin/users', requireAuth, requireAdmin, async (req, res) => {
  const users = await db.listUsers();
  res.json({ users });
});
app.post('/api/admin/users/:id/access', requireAuth, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { is_premium, premium_until } = req.body;
  await db.updateUserAccess(id, { is_premium: !!is_premium, premium_until: premium_until || null });
  res.json({ ok: true });
});
app.post('/api/admin/users/:id/admin-note', requireAuth, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const note = (req.body && typeof req.body.admin_note === 'string') ? req.body.admin_note : '';
  await db.updateUserAdminNote(id, note);
  res.json({ ok: true });
});
app.delete('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (id === req.user.id) return res.status(400).json({ error: '자기 계정은 삭제할 수 없습니다.' });
  await db.deleteUser(id);
  res.json({ ok: true });
});

// ─── 문제 접근 제어 API (무료: 최근 50문항 per subject + 키워드 3-5위) ────
// 프론트엔드는 /api/problems 를 fetch 하여 권한에 따른 필터된 리스트를 받는다.
function loadAllProblems() {
  const filePath = path.join(__dirname, 'data', 'problems.js');
  const src = fs.readFileSync(filePath, 'utf8');
  const m = src.match(/window\.PROBLEMS\s*=\s*(\[[\s\S]*?\]);?\s*$/m);
  if (!m) return [];
  try { return JSON.parse(m[1]); } catch (e) { return []; }
}
// Use a fixed sample set for every visitor. Changing URL filters cannot unlock
// arbitrary private questions. Keep the existing public and signed-in sets.
function withSamples(visible, all) {
  const known = new Set(visible.map(p=>p.key));
  const extra = [];
  function add(p) {
    if (!p || known.has(p.key)) return;
    known.add(p.key);
    const {exp2, ...sample} = p;
    extra.push({...sample, preview:true});
  }
  const byYear = new Map(), bySubject=new Map();
  for (const p of all) {
    if (p.reference || !p.question || !p.answer || p.revisionNote) continue;
    const group = p.year + ':' + (p.level || '');
    if (!byYear.has(group)) byYear.set(group, []);
    byYear.get(group).push(p);
    if (!bySubject.has(p.subject)) bySubject.set(p.subject, []);
    bySubject.get(p.subject).push(p);
  }
  for (const group of byYear.values()) {
    if (group.some(p=>known.has(p.key))) continue;
    const chosen=new Set();
    for (const p of group) {
      if (chosen.has(p.subject)) continue;
      add(p);chosen.add(p.subject);
      if (chosen.size === 2) break;
    }
  }
  // Include representative high-frequency keywords absent in the latest paper.
  for (const group of bySubject.values()) {
    const covered = new Set(group.filter(p=>known.has(p.key)).flatMap(p=>p.keywords||[]));
    const byWord = new Map();
    for(const p of group) for(const word of (p.keywords||[])) {
      if(covered.has(word)) continue;
      if (!byWord.has(word)) byWord.set(word,[]);
      byWord.get(word).push(p);
    }
    let count=0;
    for(const [word,rows] of [...byWord].sort((a,b)=>b[1].length-a[1].length)){
      if(covered.has(word)) continue;
      const pick=rows.reduce((a,b)=>a.year>=b.year?a:b);
      add(pick);
      for (const tag of pick.keywords||[]) covered.add(tag);
      if (++count===4) break;
    }
  }
  return visible.concat(extra);
}

const ALL_PROBLEMS = loadAllProblems();

function computeFullSubjectKeywords(problems) {
  // 전체 데이터 기반 과목별 키워드 빈도. 무료/유료 동일하게 보임.
  const bySubKw = {};
  for (const p of problems) {
    const s = p.subject;
    if (!bySubKw[s]) bySubKw[s] = {};
    for (const k of (p.keywords || [])) {
      bySubKw[s][k] = (bySubKw[s][k] || 0) + 1;
    }
  }
  const result = {};
  for (const s of Object.keys(bySubKw)) {
    result[s] = Object.entries(bySubKw[s]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }
  return result;
}

const YEARS = [...new Set(ALL_PROBLEMS.map(p => Number(p.year)).filter(Number.isFinite))].sort((a, b) => b - a);
const LATEST_YEAR = YEARS[0] || null;
const RECENT_PROBLEMS = ALL_PROBLEMS.filter(p => Number(p.year) === LATEST_YEAR);
const YEARS_INDEX = YEARS.map(year => ({ year, count: ALL_PROBLEMS.filter(p => Number(p.year) === year).length }));
const PUBLIC_PROBLEMS = withSamples(RECENT_PROBLEMS, ALL_PROBLEMS);
const ALL_KEYWORDS = computeFullSubjectKeywords(ALL_PROBLEMS);

function availableProblems(req) {
  return isFullAccess(req) ? ALL_PROBLEMS : PUBLIC_PROBLEMS;
}
function studyScope(req) {
  return { account: req.user ? String(req.user.id) : 'guest', full: isFullAccess(req), latestYear: LATEST_YEAR };
}
app.get('/api/problems', (req, res) => {
  const scope = studyScope(req);
  res.set('Cache-Control', 'private, no-store');
  res.json({ problems: availableProblems(req), allowedKeywords: null, user: accessInfo(req),
    totalCount: ALL_PROBLEMS.length, fullSubjectKeywords: ALL_KEYWORDS, scope });
});
function progressFrames(problems, attempts, now = Date.now()) {
  const frames = new Map();
  const makeFrame = name => ({ name, total: 0, solved: 0, correct: 0, week: Array(7).fill(0) });
  const all = makeFrame('전체');
  const day = 86400000;
  const koreaDay = timestamp => Math.floor((timestamp + 9 * 3600000) / day);
  const today = koreaDay(now);
  for (const problem of problems) {
    if (!frames.has(problem.subject)) frames.set(problem.subject, makeFrame(problem.subject));
    const subject = frames.get(problem.subject);
    all.total++;
    subject.total++;
    const attempt = attempts[problem.key];
    if (!attempt) continue;
    subject.solved++;
    all.solved++;
    if (attempt.correct) {
      subject.correct++;
      all.correct++;
    }
    const age = today - koreaDay(Number(attempt.ts));
    if (age >= 0 && age < 7) {
      all.week[6 - age]++;
      subject.week[6 - age]++;
    }
  }
  return [all, ...frames.values()];
}

app.get('/api/study-overview', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const scope = studyScope(req);
  const available = availableProblems(req);
  try {
    const attempts = req.user ? (await db.getUserState(req.user.id)).attempts : null;
    const solved = attempts && available.map(p => attempts[p.key]).filter(Boolean);
    const frames = scope.full ? progressFrames(available, attempts || {}) : undefined;
    res.json({ scope, years: YEARS_INDEX, total: available.length, progressFrames: frames,
      keys: req.user ? undefined : available.map(p => p.key),
      solved: solved ? solved.length : null, correct: solved ? solved.filter(a => a.correct).length : null });
  } catch (error) { res.status(503).json({ error: '학습현황을 불러오지 못했습니다.' }); }
});

// ─── 2차(논술)·3차(면접) 기출 API ───
// 유료/관리자: 전체 공개 · 무료/비로그인: 최근 1개년만 원문 공개, 나머지는 메타(연도·과목·배점·출제기준)만
function loadJson(name) {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'data', name), 'utf8')); } catch (e) { return []; }
}
const EXAM2 = loadJson('exam2.json');
const EXAM3 = loadJson('exam3.json');
function firstPerPaper(items) {
  const first=new Map();
  for(const item of items) {
    const key=item.year+':'+(item.field||item.subject||'');
    if(!first.has(key))first.set(key,item);
  }
  return new Set(items.filter(x=>{
    const y=first.get(x.year+':'+(x.field||x.subject||''));
    return x===y || (x.qno!=null && x.qno===y.qno && x.session===y.session);
  }));
}
function isFullAccess(req) { return !!(req.user && (req.user.is_admin || (req.user.isPremiumActive))); }
function accessInfo(req) {
  return req.user ? { email: req.user.email, isPremiumActive: !!req.user.isPremiumActive, is_admin: !!req.user.is_admin } : null;
}
app.get('/api/exam2', (req, res) => {
  const full = isFullAccess(req);
  const latestYear = EXAM2.reduce((m, x) => Math.max(m, x.year), 0);
  const writtenSamples = firstPerPaper(EXAM2);
  const items = EXAM2.map(x => (full || x.year === latestYear || writtenSamples.has(x)) ? x : {
    year: x.year, round: x.round, subject: x.subject, session: x.session, qno: x.qno, sub: x.sub,
    points: x.points, qpoints: x.qpoints, type: x.type, category: x.category, locked: true,
  });
  res.set('Cache-Control', 'no-store, private');
  res.json({ items, latestYear, full, user: accessInfo(req), totalCount: EXAM2.length });
});
// 2차 통계 대시보드용: 원문 없이 메타·키워드만 (전체 공개)
const PASS_STATS = {
  // 큐넷 「공인노무사 자격시험 차수별 통계자료(2020~2025)」, 2013~2019 2차는 법률저널 보도 기준
  second: [[2013,2001,250],[2014,2135,250],[2015,2237,250],[2016,3022,250],[2017,3131,253],[2018,3018,300],[2019,3231,303],
           [2020,3871,343],[2021,4514,322],[2022,5128,549],[2023,4724,395],[2024,3682,330],[2025,5473,418]],
  first:  [[2020,6203,3438],[2021,6692,3413],[2022,7002,4221],[2023,8611,3019],[2024,9602,2149],[2025,10238,5054]],
  third:  [[2020,343,343],[2021,322,320],[2022,551,551],[2023,395,395],[2024,329,329],[2025,418,418]],
};
app.get('/api/exam2/stats', (req, res) => {
  const items = EXAM2.map(x => ({ year: x.year, subject: x.subject, session: x.session, qno: x.qno, sub: x.sub,
    points: x.points, type: x.type, category: x.category, keywords: x.keywords }));
  const iv = EXAM3.map(x => ({ year: x.year, type: x.type }));
  const full = isFullAccess(req);
  // 2차 분석은 Premium 전용: 무료/비로그인에는 키워드 2개·출제기준 없이 티저만 제공
  const out = full ? items : items.map(x => Object.assign({}, x, { keywords: (x.keywords || []).slice(0, 2), category: '' }));
  res.set('Cache-Control', 'no-store, private');
  res.json({ items: out, interview: iv, pass: PASS_STATS, full, user: accessInfo(req) });
});
app.get('/api/exam3', (req, res) => {
  const full = isFullAccess(req);
  const latestYear = EXAM3.reduce((m, x) => Math.max(m, x.year || 0), 0);
  const items = EXAM3.map(x => (full || x.year === latestYear) ? x : { year: x.year, yearLabel: x.yearLabel, type: x.type, locked: true });
  res.set('Cache-Control', 'no-store, private');
  res.json({ items, latestYear, full, user: accessInfo(req), totalCount: EXAM3.length });
});

// ─── /data/problems.js 동적 라우트 (정적 미들웨어보다 위에 위치) ───
// 무료/비로그인이 정적 파일로 전체 ALL_PROBLEMS을 받는 우회 차단
app.get('/data/problems.js', (req, res) => {
  const problems = availableProblems(req);
  res.set('Content-Type', 'application/javascript; charset=utf-8');
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.send('window.__STUDY_SCOPE__ = ' + JSON.stringify(studyScope(req)) + ';window.PROBLEMS = ' + JSON.stringify(problems) + ';');
});

// ─── 검색 유입용 공개 기출문제·해설 페이지(/q) + 동적 sitemap ───
app.get('/q/:year(\\d{4})/:subject/:num(\\d+)', (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const year = Number(req.params.year);
  if (!YEARS.includes(year) || year === LATEST_YEAR || isFullAccess(req)) return next();
  res.redirect(302, '/exam.html?mode=year&year=' + year);
});
try {
  require('./seo')(app, ALL_PROBLEMS, { host: PRIMARY_HOST, exam: '공인노무사', level: '1차', roundOf: y => `제${Number(y)-1991}회` });
} catch (e) { console.error('[SEO]', e.message); }

// ─── Static (#3: whitelist — block server.js, package.json, .bat, .md, scripts/, data/) ───
// Only serve from explicit asset directories + a fixed list of root HTML files.
const STATIC_DIRS = ['css', 'js', 'images'];
for (const dir of STATIC_DIRS) {
  app.use('/' + dir, express.static(path.join(__dirname, dir), {
    dotfiles: 'deny',
    index: false,
  }));
}
const ALLOWED_ROOT_FILES = new Set([
  'way-pass.js', 'way-pass.css',
  'study-tools.js', 'index.html', 'login.html', 'signup.html', 'dashboard.html', 'exam.html',
  'admin.html', 'subjects.html', 'years.html', 'exam2.html', 'interview.html', 'dashboard2.html',
  'manifest.json', 'service-worker.js', 'robots.txt', 'sitemap.xml',
  'llms.txt', 'favicon.ico', 'ads.txt',
]);
app.get(/^\/([^\/]+\.[a-z0-9]+)$/i, (req, res, next) => {
  const fname = req.params[0];
  if (!ALLOWED_ROOT_FILES.has(fname)) {
    return res.status(404).send('Not found');
  }
  res.sendFile(path.join(__dirname, fname));
});
// Serve extensionless routes via .html lookup if whitelisted
app.get(/^\/([a-z0-9_\-]+)\/?$/i, (req, res, next) => {
  const name = req.params[0];
  const candidate = name + '.html';
  if (!ALLOWED_ROOT_FILES.has(candidate)) return next();
  res.sendFile(path.join(__dirname, candidate));
});
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ─── Start ──────────────────────────────────────────────────
(async () => {
  try { await db.init(); } catch (e) { console.error('[DB INIT]', e.message); }
  try { await membership.init(); } catch (e) { console.error('[MEMBERSHIP INIT]', e.message); }
  // ADMIN_EMAIL 사용자 자동 admin 보장 (재배포 시마다 멱등 실행)
  try {
    const adminUser = await db.getUserByEmail(ADMIN_EMAIL);
    if (adminUser && !adminUser.is_admin) {
      await db.updateUserAdmin(adminUser.id, true);
      console.log('[INIT] ADMIN_EMAIL 자동 승격 완료:', adminUser.email);
    } else if (adminUser) {
      console.log('[INIT] ADMIN_EMAIL 이미 admin:', adminUser.email);
    } else {
      console.log('[INIT] ADMIN_EMAIL 미가입 (가입 시 자동 admin 됨):', ADMIN_EMAIL);
    }
  } catch (e) { console.warn('[INIT] admin 보장 실패:', e.message); }
  app.listen(PORT, () => {
    console.log(`[${SITE_NAME}] 서버 실행 중: http://localhost:${PORT}`);
    if (usePg) console.log('[DB] Postgres (DATABASE_URL)'); else console.log('[DB] JSON file (data/users.json) — 로컬 전용');
    if (!mailer) console.log('[MAIL] SMTP 미설정 — 신규가입 알림은 콘솔 로그로만 출력됩니다.');
  });
})();