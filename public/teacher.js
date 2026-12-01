const $ = s => document.querySelector(s), view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const post = (u, d) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d || {}) });
const ROLE = { admin: '管理員', teacher: '教師', pending: '待核准' };
let grade = '';

$('#home').onclick = () => { location.href = '/'; };
$('#logout').onclick = async () => { await post('/api/auth/logout'); init(); };

async function init() {
  let me;
  try { me = await (await fetch('/api/auth/me')).json(); } catch { view.innerHTML = '<div class="box"><p class="err">無法連線，請稍後再試。</p></div>'; return; }
  $('#logout').hidden = !me.user;
  if (!me.user) return authView(me.hasUsers ? 'login' : 'register', !me.hasUsers);
  if (me.user.role === 'pending') return pendingView(me.user);
  dashboard(me.user);
}

function authView(mode, first) {
  const reg = mode === 'register';
  view.innerHTML = `<div class="box"><small class="pixel" style="color:var(--mint)">${reg ? 'SIGN UP' : 'LOGIN'}</small>
<h2>${first ? '建立管理員帳號' : reg ? '註冊教師帳號' : '教師登入'}</h2>
${first ? '<p class="hint">這是第一次使用：<b>第一位註冊的帳號會成為管理員</b>，之後可以核准其他老師。</p>' : reg ? '<p class="hint">註冊後需由管理員核准，才能查看學習統計。</p>' : ''}
<form class="form" id="f"><label>帳號<input name="username" autocomplete="username" required minlength="3" maxlength="20" placeholder="3～20 字，中英文、數字、底線"></label>
<label>密碼<input name="password" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" required minlength="8" maxlength="100" placeholder="至少 8 個字"></label>
${reg ? '<label>再輸入一次密碼<input name="again" type="password" autocomplete="new-password" required minlength="8" maxlength="100"></label>' : ''}
<p class="err" id="msg" role="alert"></p><div class="row"><button class="primary" type="submit">${reg ? '註冊' : '登入'}</button>
${first ? '' : `<button type="button" id="sw">${reg ? '已有帳號？登入' : '申請新帳號'}</button>`}</div></form></div>`;
  const sw = $('#sw'); if (sw) sw.onclick = () => authView(reg ? 'login' : 'register', false);
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), msg = $('#msg'), btn = e.target.querySelector('.primary');
    if (reg && f.get('password') !== f.get('again')) { msg.textContent = '兩次輸入的密碼不一樣。'; return; }
    btn.disabled = true; msg.textContent = '';
    try {
      const r = await post(reg ? '/api/auth/register' : '/api/auth/login', { username: f.get('username'), password: f.get('password') });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { msg.textContent = d.error || '失敗，請再試一次。'; btn.disabled = false; return; }
      if (reg && d.role === 'pending') { view.innerHTML = '<div class="box"><h2>註冊完成</h2><p class="ok">帳號已送出，請等待管理員核准後再登入。</p><button id="back">回到登入</button></div>'; $('#back').onclick = () => authView('login', false); return; }
      init();
    } catch { msg.textContent = '無法連線，請稍後再試。'; btn.disabled = false; }
  };
}

function pendingView(u) {
  view.innerHTML = `<div class="box"><small class="pixel" style="color:var(--pink)">WAITING</small><h2>等待管理員核准</h2><p>「${esc(u.username)}」尚未獲得查看權限。請聯絡管理員核准後，重新整理本頁。</p><button id="re">重新整理</button></div>`;
  $('#re').onclick = init;
}

const bars = (rows, label, val, text, max) => rows.length ? `<div class="bars">${rows.map(x => `<div class="bar"><span>${esc(label(x))}</span><i style="width:${max ? Math.max(1, Math.round(val(x) / max * 100)) : 0}%"></i><span>${esc(text(x))}</span></div>`).join('')}</div>` : '<p class="hint">尚無資料</p>';

async function dashboard(me) {
  view.innerHTML = '<div class="box"><p>載入中…</p></div>';
  let s;
  try {
    const r = await fetch('/api/teacher/stats' + (grade ? '?grade=' + grade : ''));
    if (r.status === 401 || r.status === 403) return init();
    s = await r.json();
  } catch { view.innerHTML = '<div class="box"><p class="err">無法載入資料。</p></div>'; return; }
  const tabs = ['', 1, 2, 3, 4, 5, 6].map(x => `<button data-g="${x}" class="${String(x) === grade ? 'on' : ''}">${x ? x + ' 年級' : '全部'}</button>`).join('');
  const total = s.ranks.reduce((a, x) => a + x.n, 0);
  const mS = Math.max(0, ...s.stages.map(x => x.n)), mD = Math.max(0, ...s.daily.map(x => x.n));
  view.innerHTML = `<div class="box"><small class="pixel" style="color:var(--mint)">${esc(ROLE[me.role])} · ${esc(me.username)}</small><h2>學習統計</h2>
<div class="tabs">${tabs}</div>
<div class="stats"><div class="stat"><small>答錯總次數</small><b>${s.players.n}</b></div><div class="stat"><small>有答錯紀錄的學生</small><b>${s.players.p}</b></div><div class="stat"><small>通關人次</small><b>${total}</b></div>${s.ranks.map(x => `<div class="stat"><small>評級 ${esc(x.rank)}</small><b>${x.n}</b></div>`).join('')}</div></div>
<div class="box"><h2>各關卡答錯次數</h2><p class="hint">次數愈多，代表這一關愈難。</p>${bars(s.stages, x => x.stage, x => x.n, x => x.n + ' 次／' + x.p + ' 人', mS)}</div>
<div class="box"><h2>近 14 天答錯趨勢</h2>${bars(s.daily, x => x.d.slice(5), x => x.n, x => x.n + ' 次', mD)}</div>
<div class="box"><h2>排行榜前 10</h2>${s.tops.length ? `<div style="overflow-x:auto"><table><tr><th>#</th><th>暱稱</th><th>題目</th><th>分數</th><th>評級</th><th>年級</th></tr>${s.tops.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name)}</td><td>${esc(x.title)}</td><td>${x.score}</td><td>${esc(x.rank)}</td><td>${x.grade ?? ''}</td></tr>`).join('')}</table></div>` : '<p class="hint">尚無資料</p>'}</div>
<div class="box" id="classes"><h2>班級與學生作文簿</h2><p>載入中…</p></div>
${me.role === 'admin' ? '<div class="box" id="users"><h2>帳號管理</h2><p>載入中…</p></div>' : ''}`;
  view.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { grade = b.dataset.g; dashboard(me); });
  classes();
  if (me.role === 'admin') users();
}

async function users() {
  const box = $('#users');
  let list;
  try { list = await (await fetch('/api/admin/users')).json(); } catch { box.innerHTML = '<h2>帳號管理</h2><p class="err">無法載入帳號。</p>'; return; }
  box.innerHTML = `<h2>帳號管理</h2><p class="hint">新註冊的帳號要先「核准」才能查看統計。</p><div style="overflow-x:auto"><table><tr><th>帳號</th><th>身分</th><th>註冊日</th><th></th></tr>${list.map(u => `<tr><td>${esc(u.username)}</td><td>${esc(ROLE[u.role])}</td><td>${esc(u.created_at.slice(0, 10))}</td><td>${u.role === 'admin' ? '' : `${u.role === 'pending' ? `<button class="mini" data-a="approve" data-id="${u.id}">核准</button> ` : ''}<button class="mini" data-a="delete" data-id="${u.id}">刪除</button>`}</td></tr>`).join('')}</table></div><p class="err" id="umsg"></p>`;
  box.querySelectorAll('button[data-a]').forEach(b => b.onclick = async () => {
    if (b.dataset.a === 'delete' && b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = '再按一次確認'; return; }
    const r = await post('/api/admin/users', { id: +b.dataset.id, action: b.dataset.a });
    if (!r.ok) { $('#umsg').textContent = (await r.json().catch(() => ({}))).error || '操作失敗'; return; }
    users();
  });
}


// ---- 班級與學生作文簿 ----
const get = u => fetch(u).then(async x => ({ ok: x.ok, d: await x.json().catch(() => ({})) }));
const confirm2 = (b, label, fn) => { b.onclick = async () => { if (b.dataset.c !== '1') { b.dataset.c = '1'; b.textContent = '再按一次確認'; setTimeout(() => { if (b.isConnected) { b.dataset.c = ''; b.textContent = label } }, 4000); return } await fn() } };
const reportHTML = R => R.dims.map(d => `<div class="dim"><b>${esc(d.name)}　${'★'.repeat(d.stars)}${'☆'.repeat(5 - d.stars)}　${d.got} / ${d.max}</b>${d.items.map(x => `<p class="crit ${x.got === x.max ? 'full' : x.got ? 'part' : 'none'}"><span>${x.got === x.max ? '✔' : x.got ? '△' : '✘'}</span> ${esc(x.name)}　<small>${x.got} / ${x.max}</small>${x.got < x.max ? `<br><small class="tip">${esc(x.tip)}</small>` : ''}</p>`).join('')}</div>`).join('');

async function classes() {
  const box = $('#classes');
  const { ok, d } = await get('/api/teacher/classes');
  if (!ok) { box.innerHTML = '<h2>班級與學生作文簿</h2><p class="err">無法載入班級。</p>'; return; }
  box.innerHTML = `<h2>班級與學生作文簿</h2><p class="hint">建立班級後，把「班級代碼」給學生。學生在遊戲的「我的作文簿」輸入班級代碼、姓名和座號就能登入並保存作文。代碼外流時，按「換新代碼」，舊代碼和所有學生的登入會立刻失效。</p>
<form class="row" id="cf"><input name="name" maxlength="20" required placeholder="班級名稱，例如：五年二班"><button class="primary" type="submit">建立班級</button></form><p class="err" id="cmsg"></p>
${d.length ? `<div style="overflow-x:auto"><table><tr><th>班級</th><th>班級代碼</th><th>學生</th><th>建立者</th><th></th></tr>${d.map(c => `<tr><td>${esc(c.name)}</td><td><b style="font:16px 'Press Start 2P','Courier New',monospace;color:var(--gold);letter-spacing:2px">${esc(c.code)}</b></td><td>${c.students}</td><td>${esc(c.owner)}</td><td><button class="mini" data-a="view" data-id="${c.id}" data-n="${esc(c.name)}">查看學生</button> <button class="mini" data-a="rotate" data-id="${c.id}">換新代碼</button> <button class="mini" data-a="delete" data-id="${c.id}">刪除班級</button></td></tr>`).join('')}</table></div>` : '<p class="hint">還沒有班級。</p>'}<div id="stuview"></div>`;
  $('#cf').onsubmit = async e => {
    e.preventDefault();
    const r = await post('/api/teacher/classes', { action: 'create', name: new FormData(e.target).get('name') });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { $('#cmsg').textContent = j.error || '建立失敗'; return; }
    await classes(); $('#cmsg').textContent = '';
  };
  box.querySelectorAll('button[data-a]').forEach(b => {
    const id = +b.dataset.id, label = b.textContent;
    if (b.dataset.a === 'view') b.onclick = () => students(id, b.dataset.n);
    else confirm2(b, label, async () => {
      const r = await post('/api/teacher/classes', { action: b.dataset.a, id });
      if (!r.ok) { $('#cmsg').textContent = (await r.json().catch(() => ({}))).error || '操作失敗'; return; }
      classes();
    });
  });
}

async function students(cid, cname) {
  const v = $('#stuview');
  v.innerHTML = '<p>載入中…</p>';
  const { ok, d } = await get('/api/teacher/students?class=' + cid);
  if (!ok) { v.innerHTML = '<p class="err">無法載入學生。</p>'; return; }
  v.innerHTML = `<h2>${esc(cname)} · 學生（${d.length}）</h2>${d.length ? `<div style="overflow-x:auto"><table><tr><th>座號</th><th>姓名／暱稱</th><th>作文數</th><th>密碼</th><th></th></tr>${d.map(s => `<tr><td>${s.seat}</td><td>${esc(s.name)}</td><td>${s.essays}</td><td class="pincell" data-id="${s.id}">${s.haspin ? `<button class="mini" data-a="pin" data-id="${s.id}">查看密碼</button>` : '<small>尚未設定</small>'} <button class="mini" data-a="resetpin" data-id="${s.id}">重設密碼</button></td><td><button class="mini" data-a="essays" data-id="${s.id}">查看作文</button> <button class="mini" data-a="del" data-id="${s.id}">刪除</button></td></tr>`).join('')}</table></div><p class="hint">學生忘記密碼時，按「查看密碼」告訴他；也可以「重設密碼」產生一組新的。學生輸入錯誤的姓名或座號會變成另一位學生，可以在這裡刪除（作文也會一併刪除）。</p><p class="err" id="smsg"></p>` : '<p class="hint">還沒有學生登入過。</p>'}<div id="essview"></div>`;
  v.querySelectorAll('button[data-a]').forEach(b => {
    const id = +b.dataset.id, label = b.textContent;
    if (b.dataset.a === 'essays') b.onclick = () => essays(id);
    else if (b.dataset.a === 'pin') b.onclick = async () => {
      const r = await get('/api/teacher/pin?student=' + id), cell = b.parentElement;
      cell.innerHTML = `<b style="font:16px 'Press Start 2P','Courier New',monospace;color:var(--gold);letter-spacing:2px">${esc(r.d.pin || '無法解開')}</b>`;
      setTimeout(() => { if (cell.isConnected) students(cid, cname); }, 15000);
    };
    else if (b.dataset.a === 'resetpin') confirm2(b, label, async () => {
      const r = await post('/api/teacher/students', { action: 'resetpin', id }), j = await r.json().catch(() => ({}));
      if (!r.ok) { $('#smsg').textContent = j.error || '重設失敗'; return; }
      const cell = b.parentElement;
      cell.innerHTML = `新密碼：<b style="font:16px 'Press Start 2P','Courier New',monospace;color:var(--gold);letter-spacing:2px">${esc(j.pin)}</b>`;
      setTimeout(() => { if (cell.isConnected) students(cid, cname); }, 20000);
    });
    else confirm2(b, label, async () => { const r = await post('/api/teacher/students', { action: 'delete', id }); if (r.ok) { classes().then(() => students(cid, cname)); } });
  });
}

async function essays(sid) {
  const v = $('#essview');
  v.innerHTML = '<p>載入中…</p>';
  const { ok, d } = await get('/api/teacher/essays?student=' + sid);
  if (!ok) { v.innerHTML = '<p class="err">無法載入作文。</p>'; return; }
  v.innerHTML = `<h3>${esc(d.student.name)}（${d.student.seat} 號）的作文簿</h3>` + (d.essays.length ? d.essays.map(e => {
    let R = null; try { R = JSON.parse(e.report); } catch { }
    return `<details><summary>${esc(e.created_at.slice(0, 10))}　〈${esc(e.title)}〉　${esc(e.rank)}　${e.pts}/${e.max} 分　${(e.draft.match(/\p{Script=Han}/gu) || []).length} 字</summary><p style="white-space:pre-wrap">${esc(e.draft)}</p>${R && R.dims ? reportHTML(R) : ''}</details>`;
  }).join('') : '<p class="hint">這位學生還沒有作文。</p>');
}

init();
