const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8' } });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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

async function limited(env, key) {
  if (!env.RL) return false;
  try { return !(await env.RL.limit({ key })).success; } catch { return false; }
}

// ---- 老師後台（Basic Auth，密碼存在 Worker secret TEACHER_PASSWORD）----
function authed(req, env) {
  if (!env.TEACHER_PASSWORD) return false;
  const h = req.headers.get('authorization') || '';
  if (!h.startsWith('Basic ')) return false;
  let p = '';
  try { p = new TextDecoder().decode(Uint8Array.from(atob(h.slice(6)), c => c.charCodeAt(0))).split(':').slice(1).join(':'); } catch { return false; }
  if (p.length !== env.TEACHER_PASSWORD.length) return false;
  let d = 0;
  for (let i = 0; i < p.length; i++) d |= p.charCodeAt(i) ^ env.TEACHER_PASSWORD.charCodeAt(i);
  return d === 0;
}
const bar = (n, max) => `<span class="bar" style="width:${max ? Math.round(n / max * 100) : 0}%"></span>`;

async function teacherPage(env, url) {
  const g = url.searchParams.get('grade');
  const gw = g && /^[1-6]$/.test(g) ? ' AND grade=' + g : '';
  const q = async sql => (await env.DB.prepare(sql).all()).results;
  const [stages, daily, players, tops, sc] = await Promise.all([
    q(`SELECT stage, COUNT(*) n, COUNT(DISTINCT pid) p FROM logs WHERE 1=1${gw} GROUP BY stage ORDER BY n DESC`),
    q(`SELECT date(created_at) d, COUNT(*) n FROM logs WHERE created_at >= date('now','-13 days')${gw} GROUP BY d ORDER BY d`),
    q(`SELECT COUNT(DISTINCT pid) p, COUNT(*) n FROM logs WHERE 1=1${gw}`),
    q(`SELECT name,title,score,rank,grade,created_at FROM scores WHERE 1=1${gw} ORDER BY score DESC LIMIT 10`),
    q(`SELECT rank, COUNT(*) n FROM scores WHERE 1=1${gw} GROUP BY rank ORDER BY rank`)
  ]);
  const mS = Math.max(0, ...stages.map(x => x.n)), mD = Math.max(0, ...daily.map(x => x.n));
  const tabs = ['', 1, 2, 3, 4, 5, 6].map(x => `<a href="/teacher${x ? '?grade=' + x : ''}" class="${String(x) === (g || '') ? 'on' : ''}">${x ? x + ' 年級' : '全部'}</a>`).join('');
  const html = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>老師後台｜小作家冒險島</title>
<style>body{font:16px/1.6 system-ui,'Noto Sans TC',sans-serif;max-width:860px;margin:0 auto;padding:16px;background:#111;color:#eee}h1{font-size:22px}h2{font-size:17px;margin-top:28px;border-bottom:1px solid #444;padding-bottom:4px}
nav a{display:inline-block;margin:0 6px 6px 0;padding:4px 12px;border:1px solid #555;border-radius:99px;color:#ccc;text-decoration:none}nav a.on{background:#ffd24a;color:#000;border-color:#ffd24a}
.row{display:grid;grid-template-columns:90px 1fr 110px;gap:8px;align-items:center;margin:4px 0}.bar{display:block;height:14px;background:#ffd24a;border-radius:3px;min-width:2px}
.cards{display:flex;gap:12px;flex-wrap:wrap}.card{background:#1d1d1d;border:1px solid #333;border-radius:8px;padding:10px 16px}.card b{font-size:24px;display:block}
table{width:100%;border-collapse:collapse}td,th{padding:4px 8px;border-bottom:1px solid #333;text-align:left}small{color:#999}</style>
<p><a href="/" style="color:#ffd24a;text-decoration:none">← 回到遊戲</a></p><h1>老師後台 · 學習統計</h1><nav>${tabs}</nav>
<div class="cards"><div class="card"><small>答錯總次數</small><b>${players[0].n}</b></div><div class="card"><small>有答錯紀錄的學生</small><b>${players[0].p}</b></div>
<div class="card"><small>通關人次</small><b>${sc.reduce((a, x) => a + x.n, 0)}</b></div>${sc.map(x => `<div class="card"><small>評級 ${esc(x.rank)}</small><b>${x.n}</b></div>`).join('')}</div>
<h2>各關卡答錯次數（愈多代表愈難）</h2>${stages.map(x => `<div class="row"><span>${esc(x.stage)}</span>${bar(x.n, mS)}<span>${x.n} 次／${x.p} 人</span></div>`).join('') || '<p>尚無資料</p>'}
<h2>近 14 天答錯趨勢</h2>${daily.map(x => `<div class="row"><span>${esc(x.d.slice(5))}</span>${bar(x.n, mD)}<span>${x.n}</span></div>`).join('') || '<p>尚無資料</p>'}
<h2>排行榜前 10</h2><table><tr><th>#</th><th>暱稱</th><th>題目</th><th>分數</th><th>評級</th><th>年級</th></tr>${tops.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name)}</td><td>${esc(x.title)}</td><td>${x.score}</td><td>${esc(x.rank)}</td><td>${x.grade ?? ''}</td></tr>`).join('')}</table>
<p><small>每次重新整理即時更新。答錯紀錄保留 90 天。</small></p></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') || 'x';

    if (url.pathname === '/teacher') {
      if (!authed(req, env)) return new Response('需要密碼', { status: 401, headers: { 'www-authenticate': 'Basic realm="teacher", charset="UTF-8"' } });
      return teacherPage(env, url);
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
        if (await limited(env, 'ip:' + ip) || await limited(env, 'pid:' + pid)) return json({ error: 'too many requests' }, 429);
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
        if (await limited(env, 'ip:' + ip) || await limited(env, 'pid:' + pid)) return json({ error: 'too many requests' }, 429);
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

  // 每日清理：答錯紀錄保留 90 天；排行榜只留前 500 筆
  async scheduled(_evt, env) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM logs WHERE created_at < datetime('now','-90 days')"),
      env.DB.prepare('DELETE FROM scores WHERE id NOT IN (SELECT id FROM scores ORDER BY score DESC, id ASC LIMIT 500)')
    ]);
  }
};
