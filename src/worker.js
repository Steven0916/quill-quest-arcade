const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8' } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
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
        const grade = Math.min(6, Math.max(1, Math.floor(Number(b.grade)) || 5));
        await env.DB.prepare('INSERT INTO logs (pid,name,stage,grade) VALUES (?,?,?,?)')
          .bind(pid, String(b.name || '').slice(0, 12), stage, grade).run();
        return json({ ok: true }, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    if (url.pathname !== '/api/scores') return env.ASSETS.fetch(req);
    if (req.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT name,title,score,rank,grade,created_at FROM scores ORDER BY score DESC, id ASC LIMIT 20').all();
      return json(results);
    }
    if (req.method === 'POST') {
      let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
      const score = Math.floor(Number(b.score));
      if (!Number.isFinite(score) || score < 0 || score > 100000) return json({ error: 'bad score' }, 400);
      const rank = ['S', 'A', 'B', 'C'].includes(b.rank) ? b.rank : 'C';
      const name = String(b.name || '無名小作家').slice(0, 12);
      const title = String(b.title || '').slice(0, 40);
      const grade = Math.min(6, Math.max(1, Math.floor(Number(b.grade)) || 5));
      await env.DB.prepare('INSERT INTO scores (name,title,score,rank,grade) VALUES (?,?,?,?,?)')
        .bind(name, title, score, rank, grade).run();
      return json({ ok: true }, 201);
    }
    return json({ error: 'method not allowed' }, 405);
  }
};
