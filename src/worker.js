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


export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') || 'x';

    if (url.pathname.startsWith('/api/auth/')) return handleAuth(req, env, url, ip);

    if (url.pathname === '/api/teacher/stats' || url.pathname === '/api/admin/users') {
      const me = await currentUser(req, env);
      if (!me) return json({ error: '請先登入' }, 401);
      if (me.role === 'pending') return json({ error: '帳號尚未核准' }, 403);
      return url.pathname === '/api/admin/users' ? handleAdmin(req, env, url, me) : teacherStats(env, url);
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
      env.DB.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')")
    ]);
  }
};
