const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });

// ---- 暱稱過濾：可自行增減字詞 ----
const BAD = ['幹', '靠北', '靠杯', '機掰', '雞掰', '三小', '白癡', '白痴', '智障', '腦殘', '去死', '死全家', '操你', '肏', '婊', '賤', '垃圾', '王八', '混蛋', '他媽', '媽的', '尻', '屌', '懶叫', '性交', '做愛', '色情', '強暴',
  'fuck', 'shit', 'bitch', 'dick', 'pussy', 'asshole', 'nigg', 'porn', 'sex', 'cunt', 'slut', 'whore', 'nazi', 'rape'];
const DEFAULT_NAME = '無名小作家';
function cleanName(raw) {
  const n = String(raw || '').replace(/[\u0000-\u001f\u007f<>&"'`\\]/g, '').trim().slice(0, 12);
  if (!n) return DEFAULT_NAME;
  const flat = n.toLowerCase().replace(/[\s\-_.*+0-9!@#$%^()]/g, '');
  if (BAD.some(w => flat.includes(w))) return DEFAULT_NAME;
  if (/https?:|www\.|\.com|\.tw|line|@/i.test(n)) return DEFAULT_NAME;
  return n;
}

async function limited(limiter, key) {
  if (!limiter) return false;
  try { return !(await limiter.limit({ key })).success; } catch { return false; }
}

// ---- 帳號：PBKDF2 密碼雜湊、Session Cookie ----
const SESSION_DAYS = 7;
const MAX_PENDING = 20;
const enc = new TextEncoder();
const toHex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randHex = n => toHex(crypto.getRandomValues(new Uint8Array(n)));
async function hashPw(pw, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(saltHex.match(/../g).map(h => parseInt(h, 16)));
  return toHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256));
}
const sha256 = async s => toHex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
function safeEq(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const cookie = (name, val, maxAge, secure) => `${name}=${val}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
const getCookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).map(c => c.split('=')).find(c => c[0] === name)?.[1] || '';
const validUser = u => /^[A-Za-z0-9_一-鿿]{3,20}$/.test(u);

async function currentUser(req, env) {
  const t = getCookie(req, 'qq_session');
  if (!/^[0-9a-f]{64}$/.test(t)) return null;
  return await env.DB.prepare(
    "SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > datetime('now')"
  ).bind(await sha256(t)).first();
}
async function startSession(env, userId, secure) {
  const token = randHex(32);
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))")
    .bind(await sha256(token), userId, `+${SESSION_DAYS} days`).run();
  return cookie('qq_session', token, SESSION_DAYS * 86400, secure);
}

async function handleAuth(req, env, url, ip) {
  const secure = url.protocol === 'https:';
  const p = url.pathname;

  if (p === '/api/auth/me' && req.method === 'GET') {
    const user = await currentUser(req, env);
    const n = await env.DB.prepare('SELECT COUNT(*) n FROM users').first();
    return json({ hasUsers: n.n > 0, user: user ? { username: user.username, role: user.role } : null });
  }
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  // 只接受 JSON（瀏覽器跨站表單無法送出 JSON，搭配 SameSite=Strict 防 CSRF）
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'bad content type' }, 415);

  if (p === '/api/auth/logout') {
    const t = getCookie(req, 'qq_session');
    if (/^[0-9a-f]{64}$/.test(t)) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(t)).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie('qq_session', '', 0, secure) });
  }

  let b; try { b = await req.json(); } catch { return json({ error: '資料格式錯誤' }, 400); }
  const username = String(b.username || '').trim(), password = String(b.password || '');

  if (p === '/api/auth/register') {
    if (await limited(env.RL_LOGIN, 'reg:' + ip)) return json({ error: '操作太頻繁，請稍後再試' }, 429);
    if (!validUser(username)) return json({ error: '帳號需為 3～20 字（中英文、數字、底線）' }, 400);
    if (password.length < 8 || password.length > 100) return json({ error: '密碼需為 8～100 字' }, 400);
    const pending = await env.DB.prepare("SELECT COUNT(*) n FROM users WHERE role = 'pending'").first();
    if (pending.n >= MAX_PENDING) return json({ error: '待核准帳號過多，請聯絡管理員' }, 429);
    const salt = randHex(16), hash = await hashPw(password, salt);
    try {
      // 單一語句判斷：資料表為空時，這位註冊者即為管理員
      await env.DB.prepare(
        "INSERT INTO users (username, salt, hash, role) SELECT ?, ?, ?, CASE WHEN (SELECT COUNT(*) FROM users) = 0 THEN 'admin' ELSE 'pending' END"
      ).bind(username, salt, hash).run();
    } catch { return json({ error: '這個帳號已被使用' }, 409); }
    const u = await env.DB.prepare('SELECT id, username, role FROM users WHERE username = ?').bind(username).first();
    // 管理員註冊後直接登入；其餘帳號需等待核准
    if (u.role === 'admin') return json({ ok: true, role: u.role }, 201, { 'set-cookie': await startSession(env, u.id, secure) });
    return json({ ok: true, role: u.role }, 201);
  }

  if (p === '/api/auth/login') {
    if (await limited(env.RL_LOGIN, 'login:' + ip + ':' + username.toLowerCase())) return json({ error: '嘗試次數過多，請 1 分鐘後再試' }, 429);
    const u = await env.DB.prepare('SELECT id, username, salt, hash, role FROM users WHERE username = ?').bind(username).first();
    // 帳號不存在時也做一次雜湊，避免從回應時間猜出帳號
    const calc = await hashPw(password, u ? u.salt : '00'.repeat(16));
    if (!u || !safeEq(calc, u.hash)) return json({ error: '帳號或密碼錯誤' }, 401);
    return json({ ok: true, role: u.role }, 200, { 'set-cookie': await startSession(env, u.id, secure) });
  }
  return json({ error: 'not found' }, 404);
}

// ---- 老師後台資料（需登入且已核准）----
async function teacherStats(env, url) {
  const g = url.searchParams.get('grade');
  const gw = g && /^[1-6]$/.test(g) ? ' AND grade=' + g : '';
  const q = async sql => (await env.DB.prepare(sql).all()).results;
  const [stages, daily, players, tops, ranks] = await Promise.all([
    q(`SELECT stage, COUNT(*) n, COUNT(DISTINCT pid) p FROM logs WHERE 1=1${gw} GROUP BY stage ORDER BY n DESC`),
    q(`SELECT date(created_at) d, COUNT(*) n FROM logs WHERE created_at >= date('now','-13 days')${gw} GROUP BY d ORDER BY d`),
    q(`SELECT COUNT(DISTINCT pid) p, COUNT(*) n FROM logs WHERE 1=1${gw}`),
    q(`SELECT name,title,score,rank,grade,created_at FROM scores WHERE 1=1${gw} ORDER BY score DESC LIMIT 10`),
    q(`SELECT rank, COUNT(*) n FROM scores WHERE 1=1${gw} GROUP BY rank ORDER BY rank`)
  ]);
  return json({ grade: g || '', stages, daily, players: players[0], tops, ranks });
}

async function handleAdmin(req, env, url, me) {
  if (me.role !== 'admin') return json({ error: '需要管理員權限' }, 403);
  if (req.method === 'GET') {
    const { results } = await env.DB.prepare("SELECT id, username, role, created_at FROM users ORDER BY CASE role WHEN 'pending' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, id").all();
    return json(results);
  }
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'bad content type' }, 415);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const id = Math.floor(Number(b.id));
  const t = await env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(id).first();
  if (!t) return json({ error: '找不到帳號' }, 404);
  if (t.id === me.id || t.role === 'admin') return json({ error: '不能變更管理員帳號' }, 400);
  if (b.action === 'approve') await env.DB.prepare("UPDATE users SET role = 'teacher' WHERE id = ?").bind(id).run();
  else if (b.action === 'delete') await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id)
  ]);
  else return json({ error: 'bad action' }, 400);
  return json({ ok: true });
}



// ---- 班級、學生登入與我的作文簿 ----
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map(b => CODE_CHARS[b % CODE_CHARS.length]).join('');
const MAX_STUDENTS = 100, MAX_CLASSES = 20, MAX_ESSAYS = 200;
const STUDENT_DAYS = 30;
const hanLen = s => (String(s).match(/\p{Script=Han}/gu) || []).length;
const jsonOnly = req => (req.headers.get('content-type') || '').includes('application/json');


// ---- 學生 6 碼密碼：用 Worker 金鑰（PIN_KEY）加密後存放，老師登入後可以解開查看 ----
const fromHex = h => Uint8Array.from(h.match(/../g).map(x => parseInt(x, 16)));
async function pinKey(env) {
  if (!/^[0-9a-f]{64}$/.test(env.PIN_KEY || '')) return null;
  return crypto.subtle.importKey('raw', fromHex(env.PIN_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function encPin(env, pin) {
  const key = await pinKey(env); if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return toHex(iv) + ':' + toHex(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(pin)));
}
async function decPin(env, s) {
  try {
    const key = await pinKey(env); if (!key || !s) return null;
    const [iv, ct] = s.split(':');
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromHex(iv) }, key, fromHex(ct)));
  } catch { return null; }
}
const WEAK_PINS = new Set(['123456', '654321', '012345', '543210', '123123', '121212', '112233', '000000']);
const checkPin = p => /^\d{6}$/.test(p) ? (/^(\d)\1{5}$/.test(p) || WEAK_PINS.has(p) ? '這組密碼太容易被猜到，請換一組' : '') : '密碼要剛好 6 個數字';
const randPin = () => { let p; do { p = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0'); } while (checkPin(p)); return p; };
const MAX_FAILS = 5, LOCK_MINUTES = 10;

async function currentStudent(req, env) {
  const t = getCookie(req, 'qq_stu');
  if (!/^[0-9a-f]{64}$/.test(t)) return null;
  return await env.DB.prepare(
    "SELECT s.id, s.name, s.seat, s.class_id, c.name AS cls FROM student_sessions x JOIN students s ON s.id = x.student_id JOIN classes c ON c.id = s.class_id WHERE x.token_hash = ? AND x.expires_at > datetime('now')"
  ).bind(await sha256(t)).first();
}

async function handleStudent(req, env, url, ip) {
  const p = url.pathname, secure = url.protocol === 'https:';
  const view = s => ({ name: s.name, seat: s.seat, cls: s.cls });

  if (p === '/api/student/me' && req.method === 'GET') {
    const s = await currentStudent(req, env);
    return json({ student: s ? view(s) : null });
  }
  if (p === '/api/student/essays' && req.method === 'GET') {
    const s = await currentStudent(req, env);
    if (!s) return json({ error: '請先登入' }, 401);
    const { results } = await env.DB.prepare('SELECT id, title, grade, rank, pts, max, draft, report, created_at FROM essays WHERE student_id = ? ORDER BY id DESC LIMIT 50').bind(s.id).all();
    return json({ essays: results });
  }
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!jsonOnly(req)) return json({ error: 'bad content type' }, 415);

  if (p === '/api/student/logout') {
    const t = getCookie(req, 'qq_stu');
    if (/^[0-9a-f]{64}$/.test(t)) await env.DB.prepare('DELETE FROM student_sessions WHERE token_hash = ?').bind(await sha256(t)).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie('qq_stu', '', 0, secure) });
  }

  let b; try { b = await req.json(); } catch { return json({ error: '資料格式錯誤' }, 400); }

  // 共同：驗證班級代碼、姓名、座號
  const common = async () => {
    const code = String(b.code || '').toUpperCase().replace(/\s/g, '');
    const seat = Math.floor(Number(b.seat));
    const raw = String(b.name || '').trim();
    const name = cleanName(raw);
    if (!/^[A-Z2-9]{6}$/.test(code)) return { err: json({ error: '班級代碼是 6 個英文字母或數字，請向老師確認' }, 400) };
    if (!raw || (name === DEFAULT_NAME && raw !== DEFAULT_NAME)) return { err: json({ error: '請輸入可以使用的姓名或暱稱（最多 12 字）' }, 400) };
    if (!Number.isFinite(seat) || seat < 1 || seat > 99) return { err: json({ error: '座號請輸入 1～99' }, 400) };
    const cls = await env.DB.prepare('SELECT id, name FROM classes WHERE code = ?').bind(code).first();
    if (!cls) return { err: json({ error: '找不到這個班級代碼，請再確認' }, 401) };
    return { cls, name, seat };
  };
  const openSession = async (st, cls) => {
    const token = randHex(32);
    await env.DB.prepare("INSERT INTO student_sessions (token_hash, student_id, expires_at) VALUES (?, ?, datetime('now', ?))")
      .bind(await sha256(token), st.id, `+${STUDENT_DAYS} days`).run();
    return json({ student: { name: st.name, seat: st.seat, cls: cls.name } }, 200, { 'set-cookie': cookie('qq_stu', token, STUDENT_DAYS * 86400, secure) });
  };

  if (p === '/api/student/login') {
    if (await limited(env.RL_STU, 'stu:' + ip)) return json({ error: '嘗試太多次了，請 1 分鐘後再試' }, 429);
    const c = await common(); if (c.err) return c.err;
    const st = await env.DB.prepare("SELECT id, name, seat, pin_enc, fails, (locked_until IS NOT NULL AND locked_until > datetime('now')) AS locked FROM students WHERE class_id = ? AND seat = ? AND name = ?").bind(c.cls.id, c.seat, c.name).first();
    if (!st) return json({ error: '找不到這位同學。如果是第一次使用，請按「第一次使用」設定密碼。', code: 'nouser' }, 404);
    if (!st.pin_enc) return json({ error: '這個帳號還沒有密碼，請請老師協助重設。', code: 'nopin' }, 403);
    if (st.locked) return json({ error: '密碼錯誤太多次，已暫時鎖住。請 ' + LOCK_MINUTES + ' 分鐘後再試，或請老師幫你查看密碼。', code: 'locked' }, 429);
    const real = await decPin(env, st.pin_enc);
    if (real === null) return json({ error: '系統暫時無法驗證密碼，請請老師協助重設。' }, 503);
    if (!safeEq(String(b.pin || ''), real)) {
      const n = st.fails + 1;
      if (n >= MAX_FAILS) await env.DB.prepare("UPDATE students SET fails = 0, locked_until = datetime('now', ?) WHERE id = ?").bind(`+${LOCK_MINUTES} minutes`, st.id).run();
      else await env.DB.prepare('UPDATE students SET fails = ? WHERE id = ?').bind(n, st.id).run();
      return json({ error: n >= MAX_FAILS ? '密碼錯誤太多次，已暫時鎖住 ' + LOCK_MINUTES + ' 分鐘。可以請老師幫你查看密碼。' : '密碼不對喔（還可以再試 ' + (MAX_FAILS - n) + ' 次）。忘記的話，請老師幫你查看密碼。', code: 'badpin' }, 401);
    }
    if (st.fails) await env.DB.prepare('UPDATE students SET fails = 0, locked_until = NULL WHERE id = ?').bind(st.id).run();
    return openSession(st, c.cls);
  }

  if (p === '/api/student/register') {
    if (await limited(env.RL_STU, 'stu:' + ip)) return json({ error: '嘗試太多次了，請 1 分鐘後再試' }, 429);
    const c = await common(); if (c.err) return c.err;
    const pin = String(b.pin || '');
    const bad = checkPin(pin); if (bad) return json({ error: bad }, 400);
    const pe = await encPin(env, pin);
    if (!pe) return json({ error: '系統尚未設定好密碼功能，請聯絡老師' }, 503);
    const n = await env.DB.prepare('SELECT COUNT(*) n FROM students WHERE class_id = ?').bind(c.cls.id).first();
    if (n.n >= MAX_STUDENTS) return json({ error: '這個班級的人數已滿，請聯絡老師' }, 429);
    const ins = await env.DB.prepare('INSERT OR IGNORE INTO students (class_id, name, seat, pin_enc) VALUES (?, ?, ?, ?)').bind(c.cls.id, c.name, c.seat, pe).run();
    if (!ins.meta.changes) return json({ error: '這個姓名和座號已經註冊過了，請直接登入。忘記密碼請請老師幫你查看。', code: 'exists' }, 409);
    const st = await env.DB.prepare('SELECT id, name, seat FROM students WHERE class_id = ? AND seat = ? AND name = ?').bind(c.cls.id, c.seat, c.name).first();
    return openSession(st, c.cls);
  }

  if (p === '/api/student/pin') {
    const s = await currentStudent(req, env);
    if (!s) return json({ error: '請先登入' }, 401);
    if (await limited(env.RL, 'pin:' + s.id)) return json({ error: '操作太頻繁，請稍後再試' }, 429);
    const row = await env.DB.prepare('SELECT pin_enc FROM students WHERE id = ?').bind(s.id).first();
    const real = await decPin(env, row && row.pin_enc);
    if (real === null || !safeEq(String(b.old || ''), real)) return json({ error: '目前的密碼不對' }, 401);
    const bad = checkPin(String(b.pin || '')); if (bad) return json({ error: bad }, 400);
    await env.DB.prepare('UPDATE students SET pin_enc = ?, fails = 0, locked_until = NULL WHERE id = ?').bind(await encPin(env, String(b.pin)), s.id).run();
    return json({ ok: true });
  }

  if (p === '/api/student/essays') {
    const s = await currentStudent(req, env);
    if (!s) return json({ error: '請先登入' }, 401);
    if (await limited(env.RL, 'essay:' + s.id)) return json({ error: '操作太頻繁，請稍後再試' }, 429);
    const draft = String(b.draft || '').replace(/\u0000/g, '').slice(0, 8000);
    const grade = Math.min(6, Math.max(3, Math.floor(Number(b.grade)) || 5));
    const rank = ['S', 'A', 'B', 'C'].includes(b.rank) ? b.rank : 'C';
    const pts = Math.floor(Number(b.pts)), max = Math.floor(Number(b.max));
    if (hanLen(draft) < 100) return json({ error: '作文太短，無法儲存' }, 400);
    if (!(pts >= 0 && pts <= 100 && max > 0 && max <= 100)) return json({ error: '分數格式錯誤' }, 400);
    const title = String(b.title || '').replace(/[\u0000-\u001f<>&"'`\\]/g, '').trim().slice(0, 40) || '我的作文';
    let report = typeof b.report === 'string' ? b.report.slice(0, 12000) : null;
    if (report) { try { JSON.parse(report); } catch { report = null; } }
    const dup = await env.DB.prepare("SELECT id FROM essays WHERE student_id = ? AND draft = ? AND created_at > datetime('now','+8 hours','-10 minutes') LIMIT 1").bind(s.id, draft).first();
    if (dup) return json({ ok: true, id: dup.id });
    const cnt = await env.DB.prepare('SELECT COUNT(*) n FROM essays WHERE student_id = ?').bind(s.id).first();
    if (cnt.n >= MAX_ESSAYS) return json({ error: '作文簿已滿，請請老師協助整理' }, 429);
    const r = await env.DB.prepare('INSERT INTO essays (student_id, title, grade, rank, pts, max, draft, report) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(s.id, title, grade, rank, pts, max, draft, report).run();
    return json({ ok: true, id: r.meta.last_row_id }, 201);
  }
  return json({ error: 'not found' }, 404);
}

// ---- 教師：班級與學生作文簿 ----
async function ownClass(env, me, id) {
  const c = await env.DB.prepare('SELECT id, name, code, owner_id FROM classes WHERE id = ?').bind(id).first();
  return c && (me.role === 'admin' || c.owner_id === me.id) ? c : null;
}
async function ownStudent(env, me, id) {
  const s = await env.DB.prepare('SELECT id, class_id, name, seat FROM students WHERE id = ?').bind(id).first();
  return s && await ownClass(env, me, s.class_id) ? s : null;
}

async function handleTeacherData(req, env, url, me) {
  const p = url.pathname;
  if (p === '/api/teacher/classes') {
    if (req.method === 'GET') {
      const { results } = await env.DB.prepare(
        "SELECT c.id, c.name, c.code, c.created_at, u.username AS owner, (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id) AS students FROM classes c JOIN users u ON u.id = c.owner_id WHERE (? = 1 OR c.owner_id = ?) ORDER BY c.id DESC"
      ).bind(me.role === 'admin' ? 1 : 0, me.id).all();
      return json(results);
    }
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    if (!jsonOnly(req)) return json({ error: 'bad content type' }, 415);
    let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
    if (b.action === 'create') {
      const name = String(b.name || '').replace(/[\u0000-\u001f<>&"'`\\]/g, '').trim().slice(0, 20);
      if (!name) return json({ error: '請輸入班級名稱' }, 400);
      const n = await env.DB.prepare('SELECT COUNT(*) n FROM classes WHERE owner_id = ?').bind(me.id).first();
      if (n.n >= MAX_CLASSES) return json({ error: '班級數量已達上限' }, 429);
      for (let i = 0; i < 6; i++) {
        const code = newCode();
        try { await env.DB.prepare('INSERT INTO classes (name, code, owner_id) VALUES (?, ?, ?)').bind(name, code, me.id).run(); return json({ ok: true, code }, 201); } catch { /* 代碼重複，再試 */ }
      }
      return json({ error: '建立失敗，請再試一次' }, 500);
    }
    const id = Math.floor(Number(b.id));
    const c = await ownClass(env, me, id);
    if (!c) return json({ error: '找不到班級' }, 404);
    if (b.action === 'rotate') {
      for (let i = 0; i < 6; i++) {
        const code = newCode();
        try {
          await env.DB.batch([
            env.DB.prepare('UPDATE classes SET code = ? WHERE id = ?').bind(code, id),
            env.DB.prepare('DELETE FROM student_sessions WHERE student_id IN (SELECT id FROM students WHERE class_id = ?)').bind(id)
          ]);
          return json({ ok: true, code });
        } catch { /* 重試 */ }
      }
      return json({ error: '更新失敗，請再試一次' }, 500);
    }
    if (b.action === 'delete') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM essays WHERE student_id IN (SELECT id FROM students WHERE class_id = ?)').bind(id),
        env.DB.prepare('DELETE FROM student_sessions WHERE student_id IN (SELECT id FROM students WHERE class_id = ?)').bind(id),
        env.DB.prepare('DELETE FROM students WHERE class_id = ?').bind(id),
        env.DB.prepare('DELETE FROM classes WHERE id = ?').bind(id)
      ]);
      return json({ ok: true });
    }
    return json({ error: 'bad action' }, 400);
  }

  if (p === '/api/teacher/students') {
    if (req.method === 'GET') {
      const c = await ownClass(env, me, Math.floor(Number(url.searchParams.get('class'))));
      if (!c) return json({ error: '找不到班級' }, 404);
      const { results } = await env.DB.prepare(
        'SELECT s.id, s.name, s.seat, (s.pin_enc IS NOT NULL) AS haspin, (SELECT COUNT(*) FROM essays e WHERE e.student_id = s.id) AS essays FROM students s WHERE s.class_id = ? ORDER BY s.seat, s.name'
      ).bind(c.id).all();
      return json(results);
    }
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    if (!jsonOnly(req)) return json({ error: 'bad content type' }, 415);
    let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
    const st = await ownStudent(env, me, Math.floor(Number(b.id)));
    if (!st) return json({ error: '找不到學生' }, 404);
    if (b.action === 'resetpin') {
      const pin = randPin(), pe = await encPin(env, pin);
      if (!pe) return json({ error: '系統尚未設定好密碼功能' }, 503);
      await env.DB.batch([
        env.DB.prepare('UPDATE students SET pin_enc = ?, fails = 0, locked_until = NULL WHERE id = ?').bind(pe, st.id),
        env.DB.prepare('DELETE FROM student_sessions WHERE student_id = ?').bind(st.id)
      ]);
      return json({ ok: true, pin });
    }
    if (b.action === 'delete') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM essays WHERE student_id = ?').bind(st.id),
        env.DB.prepare('DELETE FROM student_sessions WHERE student_id = ?').bind(st.id),
        env.DB.prepare('DELETE FROM students WHERE id = ?').bind(st.id)
      ]);
      return json({ ok: true });
    }
    return json({ error: 'bad action' }, 400);
  }

  if (p === '/api/teacher/pin' && req.method === 'GET') {
    const st = await ownStudent(env, me, Math.floor(Number(url.searchParams.get('student'))));
    if (!st) return json({ error: '找不到學生' }, 404);
    const row = await env.DB.prepare('SELECT pin_enc FROM students WHERE id = ?').bind(st.id).first();
    return json({ pin: await decPin(env, row && row.pin_enc) });
  }

  if (p === '/api/teacher/essays' && req.method === 'GET') {
    const st = await ownStudent(env, me, Math.floor(Number(url.searchParams.get('student'))));
    if (!st) return json({ error: '找不到學生' }, 404);
    const { results } = await env.DB.prepare('SELECT id, title, grade, rank, pts, max, draft, report, created_at FROM essays WHERE student_id = ? ORDER BY id DESC LIMIT 100').bind(st.id).all();
    return json({ student: { name: st.name, seat: st.seat }, essays: results });
  }
  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') || 'x';

    if (url.pathname.startsWith('/api/auth/')) return handleAuth(req, env, url, ip);
    if (url.pathname.startsWith('/api/student/')) return handleStudent(req, env, url, ip);

    if (url.pathname === '/api/teacher/stats' || url.pathname === '/api/admin/users' || url.pathname.startsWith('/api/teacher/')) {
      const me = await currentUser(req, env);
      if (!me) return json({ error: '請先登入' }, 401);
      if (me.role === 'pending') return json({ error: '帳號尚未核准' }, 403);
      if (url.pathname === '/api/admin/users') return handleAdmin(req, env, url, me);
      if (url.pathname === '/api/teacher/stats') return teacherStats(env, url);
      return handleTeacherData(req, env, url, me);
    }

    if (url.pathname === '/api/logs') {
      if (req.method === 'GET') {
        const all = await env.DB.prepare('SELECT stage, COUNT(*) n FROM logs GROUP BY stage').all();
        const pid = (url.searchParams.get('pid') || '').slice(0, 64);
        const mine = pid ? await env.DB.prepare('SELECT stage, COUNT(*) n FROM logs WHERE pid=? GROUP BY stage').bind(pid).all() : { results: [] };
        return json({ all: all.results, mine: mine.results });
      }
      if (req.method === 'POST') {
        let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
        const pid = String(b.pid || '').slice(0, 64), stage = String(b.stage || '').slice(0, 20);
        if (!pid || !stage) return json({ error: 'bad input' }, 400);
        if (await limited(env.RL, 'ip:' + ip) || await limited(env.RL, 'pid:' + pid)) return json({ error: 'too many requests' }, 429);
        const grade = Math.min(6, Math.max(1, Math.floor(Number(b.grade)) || 5));
        await env.DB.prepare('INSERT INTO logs (pid,name,stage,grade) VALUES (?,?,?,?)')
          .bind(pid, cleanName(b.name), stage, grade).run();
        return json({ ok: true }, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }

    if (url.pathname === '/api/scores') {
      if (req.method === 'GET') {
        const { results } = await env.DB.prepare(
          'SELECT name,title,score,rank,grade,created_at FROM scores ORDER BY score DESC, id ASC LIMIT 20').all();
        return json(results);
      }
      if (req.method === 'POST') {
        let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
        const score = Math.floor(Number(b.score));
        const pid = String(b.pid || '').slice(0, 64);
        // 遊戲內每題得分皆為 10 的倍數，且上限合理
        if (!pid || !Number.isFinite(score) || score < 0 || score > 20000 || score % 10 !== 0) return json({ error: 'bad score' }, 400);
        if (await limited(env.RL, 'ip:' + ip) || await limited(env.RL, 'pid:' + pid)) return json({ error: 'too many requests' }, 429);
        // 同一玩家 60 秒內只能登錄一次（完成一篇作文本來就需要時間）
        const recent = await env.DB.prepare("SELECT 1 FROM scores WHERE pid=? AND created_at > datetime('now','-60 seconds') LIMIT 1").bind(pid).first();
        if (recent) return json({ error: 'too frequent' }, 429);
        const rank = ['S', 'A', 'B', 'C'].includes(b.rank) ? b.rank : 'C';
        const title = String(b.title || '').replace(/[<>&"'`]/g, '').slice(0, 40);
        const grade = Math.min(6, Math.max(1, Math.floor(Number(b.grade)) || 5));
        await env.DB.prepare('INSERT INTO scores (name,title,score,rank,grade,pid) VALUES (?,?,?,?,?,?)')
          .bind(cleanName(b.name), title, score, rank, grade, pid).run();
        return json({ ok: true }, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    return env.ASSETS.fetch(req);
  },

  // 每日清理：答錯紀錄保留 90 天；排行榜只留前 500 筆；過期登入狀態
  async scheduled(_evt, env) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM logs WHERE created_at < datetime('now','-90 days')"),
      env.DB.prepare('DELETE FROM scores WHERE id NOT IN (SELECT id FROM scores ORDER BY score DESC, id ASC LIMIT 500)'),
      env.DB.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')"),
      env.DB.prepare("DELETE FROM student_sessions WHERE expires_at < datetime('now')")
    ]);
  }
};
