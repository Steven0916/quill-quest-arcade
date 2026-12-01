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
  const ai = await env.DB.prepare('SELECT n FROM ai_usage WHERE day = ?').bind(taiwanDay()).first();
  return json({ grade: g || '', stages, daily, players: players[0], tops, ranks, ai: { used: ai?.n || 0, limit: dailyLimit(env) } });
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


// ---- 自訂作文題目：AI 生成導學資料 ----
const AI_MODEL = '@cf/qwen/qwen3.8-27b';
const METHODS = ['比喻', '擬人', '排比'], ORGANS = ['視覺', '聽覺', '嗅覺', '味覺', '觸覺'];
const TOPIC_BAD = BAD.filter(w => !['幹', '垃圾', '賤'].includes(w));
const flatText = s => String(s).toLowerCase().replace(/[\s\-_.*+0-9!@#$%^()]/g, '');
const badTopic = s => TOPIC_BAD.some(w => flatText(s).includes(w));
const clip = (s, max) => String(s ?? '').replace(/[\u0000-\u001f<>&"'`\\]/g, '').trim().slice(0, max);
const FIELDS = { title: 20, key: 6, aim: 30, when: 14, where: 14, who: 12, event: 20, start: 60, middle: 60, end: 60, figure: 60, sense: 60, word: 4, typo: 4 };

function validTopic(o, title) {
  if (!o || typeof o !== 'object') return null;
  const t = { title };
  for (const [k, max] of Object.entries(FIELDS)) {
    if (k === 'title') continue;
    t[k] = clip(o[k], max);
    if (!t[k]) return null;
  }
  t.method = METHODS.includes(o.method) ? o.method : null;
  t.organ = ORGANS.includes(o.organ) ? o.organ : null;
  if (!t.method || !t.organ) return null;
  if (t.word.length < 2 || t.typo.length !== t.word.length || t.typo === t.word) return null;
  if (Object.values(t).some(v => badTopic(v))) return null;
  return t;
}

async function makeTopic(env, title, grade) {
  const level = grade <= 3 ? '三年級（句子短、用字簡單）' : grade === 4 ? '四年級' : grade === 5 ? '五年級' : '六年級（可稍微細緻）';
  const sys = '你是臺灣國小國語文寫作老師，使用臺灣繁體中文。你要依學生輸入的作文題目，設計「導學關卡」所需的素材。所有句子都用第一人稱「我」的親身經歷口吻，內容正向、適合兒童、具體可想像，不得出現暴力、色情、歧視或個資。用語要符合臺灣習慣（例如「導師」而非「班主任」、「晒」寫成「曬」）。只輸出 JSON，不要其他文字。';
  const user = `作文題目：「${title}」\n學生程度：${level}\n\n請輸出 JSON，欄位如下（每個欄位都是繁體中文字串）：\n` +
    `key：題眼，從題目中挑一個最關鍵的詞（2～4 字）\n` +
    `aim：中心想法，一句話（15 字內），例如「一句鼓勵帶來的改變」\n` +
    `when：事情發生的時間（如「校慶那天」）\nwhere：地點（如「禮堂」）\nwho：關鍵人物（如「合唱團的同學」）\n` +
    `event：事件，以「我」開頭（如「我站上舞臺」，12 字內）\n` +
    `start：故事開頭的一句話（20～35 字）\nmiddle：故事經過中最關鍵的一句話（20～35 字）\nend：故事結尾，說出自己的改變或感受（20～35 字）\n` +
    `figure：一句用了修辭的佳句（20～35 字）\nmethod：figure 所用的修辭，只能是「比喻」「擬人」「排比」其中之一，且 figure 必須真的用了這個修辭\n` +
    `sense：一句描寫感官的句子（20～35 字）\norgan：sense 主要用到的感官，只能是「視覺」「聽覺」「嗅覺」「味覺」「觸覺」其中之一\n` +
    `word：與題目相關、學生容易寫錯的正確詞語（2～3 字）\ntypo：word 的常見錯誤寫法（同樣字數，只錯一個字，必須是字形或字音相近的錯別字，例如「緊張」→「緊漲」、「鼓勵」→「鼓歷」；不可換成另一個正確的詞）\n` +
    `若題目不適合兒童（暴力、色情、歧視、髒話、個資等）或無法寫成作文，只輸出 {"error":"inappropriate"}。`;
  const res = await env.AI.run(AI_MODEL, {
    messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
    max_tokens: 900, temperature: 0.6,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: 'json_object' }
  });
  const out = res?.choices?.[0]?.message?.content ?? res?.response ?? res;
  if (out && typeof out === 'object') return out;
  const m = String(out || '').replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

const dailyLimit = env => Math.max(0, parseInt(env.DAILY_AI_LIMIT ?? '200', 10) || 0);
const taiwanDay = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
// 每次呼叫 AI 前先占用一格配額；已達上限就回傳 false（單一語句，不會超賣）
async function takeAiQuota(env) {
  const row = await env.DB.prepare(
    'INSERT INTO ai_usage (day, n) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n'
  ).bind(taiwanDay(), dailyLimit(env)).first();
  return !!row;
}

async function handleTopic(req, env, ip) {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'bad content type' }, 415);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const title = clip(b.title, 20);
  const grade = Math.min(6, Math.max(3, Math.floor(Number(b.grade)) || 5));
  if (title.length < 2) return json({ error: '題目至少要 2 個字喔' }, 400);
  if (badTopic(title) || /https?:|www\.|@/i.test(title)) return json({ error: '這個題目不適合，換一個吧！' }, 400);
  if (!env.AI) return json({ error: '導學功能尚未開啟' }, 503);
  if (await limited(env.RL_AI, 'ai:' + ip)) return json({ error: '太多人同時出題，請 1 分鐘後再試' }, 429);
  for (let i = 0; i < 2; i++) {
    if (!(await takeAiQuota(env))) return json({ error: '今天的魔法書用完了，明天再來，或先選下拉選單裡的題目！' }, 429);
    let o = null;
    try { o = await makeTopic(env, title, grade); } catch (e) { console.log('ai error', String(e)); }
    if (o && o.error) return json({ error: '這個題目不適合，換一個吧！' }, 400);
    const t = validTopic(o, title);
    if (t) return json({ topic: t });
  }
  return json({ error: '魔法書一時想不出來，請再試一次或改選內建題目' }, 502);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') || 'x';

    if (url.pathname.startsWith('/api/auth/')) return handleAuth(req, env, url, ip);
    if (url.pathname === '/api/topic') return handleTopic(req, env, ip);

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
      env.DB.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')"),
      env.DB.prepare("DELETE FROM ai_usage WHERE day < date('now','-30 days')")
    ]);
  }
};
