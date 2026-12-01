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
<div class="stats"><div class="stat"><small>答錯總次數</small><b>${s.players.n}</b></div><div class="stat"><small>有答錯紀錄的學生</small><b>${s.players.p}</b></div><div class="stat"><small>通關人次</small><b>${total}</b></div><div class="stat"><small>今日 AI 出題</small><b>${s.ai.used}/${s.ai.limit}</b></div>${s.ranks.map(x => `<div class="stat"><small>評級 ${esc(x.rank)}</small><b>${x.n}</b></div>`).join('')}</div></div>
<div class="box"><h2>各關卡答錯次數</h2><p class="hint">次數愈多，代表這一關愈難。</p>${bars(s.stages, x => x.stage, x => x.n, x => x.n + ' 次／' + x.p + ' 人', mS)}</div>
<div class="box"><h2>近 14 天答錯趨勢</h2>${bars(s.daily, x => x.d.slice(5), x => x.n, x => x.n + ' 次', mD)}</div>
<div class="box"><h2>排行榜前 10</h2>${s.tops.length ? `<div style="overflow-x:auto"><table><tr><th>#</th><th>暱稱</th><th>題目</th><th>分數</th><th>評級</th><th>年級</th></tr>${s.tops.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name)}</td><td>${esc(x.title)}</td><td>${x.score}</td><td>${esc(x.rank)}</td><td>${x.grade ?? ''}</td></tr>`).join('')}</table></div>` : '<p class="hint">尚無資料</p>'}</div>
${me.role === 'admin' ? '<div class="box" id="users"><h2>帳號管理</h2><p>載入中…</p></div>' : ''}`;
  view.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { grade = b.dataset.g; dashboard(me); });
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

init();
