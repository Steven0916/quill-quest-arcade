// 作文評分（規則式，不使用 AI，沒有額外費用）。教師可在這裡調整關鍵字、配分與等第門檻。
// 四大項、共 15 個細項，滿分 40 分：內容 12、結構 10、語句 10、用字 8。
// 字數只計漢字（不計標點、空白、英數字）；最低字數依年級：三年級 200 字，四到六年級 300 字。超過不扣分，也不會因為字多而多給分太多。
const minChars = g => g <= 3 ? 200 : 300;

const SENSE_WORDS = {
  視覺: /看見|看到|望見|瞧見|只見|發亮|閃閃|閃爍|金黃|碧綠|雪白|潔白|漆黑|通紅|火紅|顏色|光芒|影子|身影|模樣/,
  聽覺: /聽見|聽到|聲音|聲響|笑聲|歌聲|掌聲|雨聲|風聲|沙沙|啪啪|咚咚|嘩啦|滴答|轟|呼呼|嗡嗡|吱吱|鈴聲|安靜|寂靜/,
  嗅覺: /聞到|聞起來|香味|香氣|撲鼻|氣味|臭味|芬芳|飄香|清香|花香|味道飄/,
  味覺: /嚐|嘗到|吃起來|喝起來|甜甜|酸酸|苦苦|辣辣|鹹鹹|香甜|酸甜|美味|好吃|可口|滋味/,
  觸覺: /摸|輕撫|撫摸|觸摸|碰到|握住|握著|擁抱|抱著|冰涼|涼涼|暖暖|熱熱|溫暖|燙|柔軟|軟軟|粗糙|光滑|濕透|汗水|冒汗|發抖|顫抖/
};
const EMOTION = /開心|高興|快樂|難過|傷心|緊張|害怕|擔心|興奮|驚訝|感動|驕傲|得意|害羞|生氣|失望|著急|期待|放心|安心|幸福|感謝|後悔|不安|驚喜|勇氣|自豪|滿足|心跳|開懷|慚愧|難為情/;
const REFLECT = /明白|學到|學會|懂得|發現|原來|從此|從那天起|相信|知道|體會|領悟|感受到|珍惜|以後|下次|決定|希望/;
const CONNECTIVES = ['首先', '一開始', '起初', '剛開始', '接著', '後來', '不久', '突然', '忽然', '沒想到', '結果', '於是', '終於', '最後', '漸漸', '同時', '這時', '就在這時', '此時', '正當', '過了一會兒', '從那天起', '直到'];
const SIMILE = /好像|彷彿|如同|宛如|猶如|像是|像.{1,10}(一樣|似的|般)/;
const REDUP_SKIP = new Set(['爸爸', '媽媽', '哥哥', '姊姊', '姐姐', '弟弟', '妹妹', '爺爺', '奶奶', '公公', '婆婆', '叔叔', '伯伯', '阿姨', '常常', '剛剛', '往往', '謝謝', '天天', '看看', '試試', '想想']);
const FILLER = /很非常|非常很|真的真的|然後然後|很很|超級非常/;
// 常見錯別字（左：錯誤寫法，右：正確寫法）。教師可自行增加。
const WRONG_WORDS = [['以經', '已經'], ['在見', '再見'], ['因該', '應該'], ['做業', '作業'], ['迫不急待', '迫不及待'], ['再接再勵', '再接再厲'], ['一愁莫展', '一籌莫展'], ['不可思意', '不可思議']];
const STOP_START = new Set([...'我他她它你的了在是和就也都又還與但而這那有']);

const hanOf = s => (String(s).match(/\p{Script=Han}/gu) || []).join('');
const hanCount = s => hanOf(s).length;
const stripEnd = s => String(s).replace(/[，。！？、；：」』）]+$/, '');

function present(el, text) { // 欄位文字（時間、地點、人物…）是否在作文中出現：整段、或其中兩字詞出現
  const core = hanOf(String(el).replace(/[的和與及我們]/g, ''));
  if (core.length === 0) return false;
  if (core.length === 1) return text.includes(core);
  if (text.includes(core)) return true;
  for (let i = 0; i < core.length - 1; i++) if (text.includes(core.slice(i, i + 2))) return true;
  return false;
}

function shingles(s, k) { const out = new Set(); for (let i = 0; i + k <= s.length; i++) out.add(s.slice(i, i + k)); return out; }

function scoreEssay(essay, t, grade) {
  const raw = String(essay || '');
  const han = hanOf(raw), n = han.length;
  const paras = raw.split(/\n+/).map(x => x.trim()).filter(x => hanCount(x) > 0);
  const sentences = raw.split(/[。！？!?]+/).map(x => x.trim()).filter(x => hanCount(x) > 0);
  const hi = grade >= 5;
  const items = []; // {dim, name, got, max, tip}
  const add = (dim, name, got, max, tip) => items.push({ dim, name, got: Math.max(0, Math.min(max, got)), max, tip });

  // ===== 內容 =====
  const hasKey = han.includes(hanOf(t.key));
  const els = [t.when, t.where, t.who, t.event].filter(e => present(e, han)).length;
  add('內容', '切合題目', (hasKey ? 1 : 0) + (els >= 3 ? 2 : els >= 2 ? 1 : 0), 3,
    '文章要緊扣題目：寫出「' + t.key + '」，並交代時間、地點、人物和發生了什麼事。');
  const senses = Object.entries(SENSE_WORDS).filter(([, re]) => re.test(raw)).map(([k]) => k);
  const needSense = hi ? 3 : 2;
  add('內容', '細節描寫（五感）', senses.length >= needSense ? 3 : senses.length === needSense - 1 ? 2 : senses.length ? 1 : 0, 3,
    '用到的感官：' + (senses.join('、') || '還沒有') + '。試著再寫出你看見、聽見、聞到、嚐到或摸到的細節（' + (hi ? '至少 3 種' : '至少 2 種') + '）。');
  const quote = (raw.match(/「[^」]{4,}」/g) || []).length;
  add('內容', '對話或心裡的話', quote ? 2 : /心想|心裡想|暗暗|自言自語|告訴自己/.test(raw) ? 1 : 0, 2,
    '加入一句真正說出口的話，用「」框起來，讓人物更生動。');
  const feel = EMOTION.test(raw), lastP = paras[paras.length - 1] || '';
  add('內容', '感受與反思', (feel ? 1 : 0) + (REFLECT.test(lastP) ? 1 : 0), 2,
    '寫出當時的心情，並在結尾說說這件事讓你明白了什麼、有什麼改變。');
  const need = minChars(grade);
  add('內容', '篇幅充實', n >= need + 100 ? 2 : n >= need ? 1 : 0, 2, '字數不是越多越好，但再補充一個具體的小故事或細節，內容會更完整（目前 ' + n + ' 字）。');

  // ===== 結構 =====
  const needP = hi ? 4 : 3;
  add('結構', '分段', paras.length >= needP ? 3 : paras.length === needP - 1 ? 2 : paras.length === 2 ? 1 : 0, 3,
    '目前 ' + paras.length + ' 段，建議分成 ' + needP + ' 段以上：開頭、經過（可分兩段）、結尾。換行就是換段。');
  const lens = paras.map(hanCount), longest = Math.max(0, ...lens), shortest = Math.min(...(lens.length ? lens : [0]));
  const balanceBad = (shortest < 40 ? 1 : 0) + (longest / Math.max(n, 1) > 0.55 && paras.length > 1 ? 1 : 0);
  add('結構', '段落均衡', paras.length < 2 ? 0 : 2 - balanceBad, 2, '每段至少 40 字，也不要讓某一段超過全文一半，各段篇幅平均會更好讀。');
  const conn = CONNECTIVES.filter(c => raw.includes(c));
  add('結構', '轉折與連接', Math.min(3, conn.length), 3,
    '用到的連接詞：' + (conn.join('、') || '還沒有') + '。可以用「一開始、後來、沒想到、最後」讓事情的先後更清楚（至少 3 個）。');
  const first = paras[0] || '';
  add('結構', '開頭交代、結尾收束', (present(t.when, hanOf(first)) || present(t.where, hanOf(first)) ? 1 : 0) + (REFLECT.test(lastP) && paras.length > 1 ? 1 : 0), 2,
    '開頭先說明時間或地點，結尾回應全文並說出感受或收穫。');

  // ===== 語句 =====
  const clauseCount = (raw.match(/，/g) || []).length;
  const avgLen = sentences.length ? n / sentences.length : 0;
  const endsOk = /[。！？」』…]$/.test(raw.trim());
  const repeatedPunct = /[，、]{2,}|。{2,}|！{3,}|？{3,}/.test(raw);
  add('語句', '標點正確', (endsOk && !repeatedPunct ? 1 : 0) + (clauseCount / Math.max(n, 1) * 100 >= 3 ? 1 : 0) + (avgLen >= 8 && avgLen <= 40 ? 1 : 0), 3,
    '每句結尾要用句號、驚嘆號或問號；長句用逗號分開；一句話不要太短（太碎）也不要超過 40 字。目前平均每句 ' + Math.round(avgLen) + ' 字。');
  const sl = sentences.map(hanCount), mean = sl.length ? sl.reduce((a, b) => a + b, 0) / sl.length : 0;
  const sd = Math.sqrt(sl.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(sl.length, 1));
  const kinds = new Set((raw.match(/[。！？]/g) || [])).size;
  add('語句', '句式變化', (sd >= 5 ? 1 : 0) + (kinds >= 2 ? 1 : 0), 2, '長短句交錯，並適時用「！」或「？」，讓文章有節奏。');
  const reds = new Set((han.match(/([一-鿿])\1/g) || []).filter(x => !REDUP_SKIP.has(x)));
  const parallel = sentences.some(sn => { const cl = sn.split(/[，；、]/).map(x => x.trim()).filter(Boolean); const c = {}; cl.forEach(x => { const h = [...hanOf(x)][0]; if (h && !STOP_START.has(h)) c[h] = (c[h] || 0) + 1 }); return Object.values(c).some(v => v >= 3) });
  add('語句', '修辭與摹寫', (SIMILE.test(raw) ? 1 : 0) + (reds.size >= 2 ? 1 : 0) + (parallel ? 1 : 0), 3,
    '試試比喻（像、好像、彷彿）、疊字或摹聲（輕輕、沙沙、咚咚咚），或連用三個相似句型的排比。');
  const ex8 = new Set(); [t.start, t.middle, t.end, t.figure, t.sense].forEach(e => shingles(hanOf(e), 8).forEach(x => ex8.add(x)));
  const sh = [...shingles(han, 8)], copied = sh.length ? sh.filter(x => ex8.has(x)).length / sh.length : 0;
  add('語句', '原創度', copied <= 0.1 ? 2 : copied <= 0.25 ? 1 : 0, 2, '有 ' + Math.round(copied * 100) + '% 的內容跟範例句相同。範例只是參考，請換成你自己的經驗和細節。');

  // ===== 用字 =====
  const wrong = WRONG_WORDS.filter(([w]) => raw.includes(w)).map(([w, c]) => w + '→' + c);
  const topicTypo = raw.includes(t.typo);
  add('用字', '錯別字', 3 - wrong.length - (topicTypo ? 2 : 0), 3,
    '發現可能的錯字：' + ([...wrong, ...(topicTypo ? [t.typo + '→' + t.word] : [])].join('、') || '無') + '。');
  const bi = shingles(han, 2).size, biAll = Math.max(han.length - 1, 1), div = bi / biAll;
  const dupSent = sentences.filter(x => hanCount(x) >= 6).length - new Set(sentences.filter(x => hanCount(x) >= 6)).size;
  add('用字', '詞語多樣', dupSent > 0 ? 0 : div >= 0.9 ? 2 : div >= 0.8 ? 1 : 0, 2,
    (dupSent > 0 ? '有重複的句子，' : '用詞偏重複，') + '請換不同的詞語和句子來表達（詞語多樣度 ' + Math.round(div * 100) + '%）。');
  const thenCount = (raw.match(/然後/g) || []).length, starts = sentences.filter(x => /^[「『]?我/.test(x)).length;
  add('用字', '精簡不流水帳', (thenCount <= 3 ? 1 : 0) + (!FILLER.test(raw) ? 1 : 0) + (sentences.length && starts / sentences.length <= 0.5 ? 1 : 0), 3,
    '「然後」用了 ' + thenCount + ' 次（建議 3 次內）；避免「很非常」之類的贅詞；不要每句都用「我」開頭（目前 ' + Math.round(sentences.length ? starts / sentences.length * 100 : 0) + '%）。');

  const dims = ['內容', '結構', '語句', '用字'].map(name => {
    const it = items.filter(x => x.dim === name), got = it.reduce((a, b) => a + b.got, 0), max = it.reduce((a, b) => a + b.max, 0);
    return { name, got, max, stars: Math.round(got / max * 5), items: it.map(({ name, got, max, tip }) => ({ name, got, max, tip })) };
  });
  const total = dims.reduce((a, d) => a + d.got, 0), max = dims.reduce((a, d) => a + d.max, 0), pct = total / max;
  const rank = pct >= 0.9 ? 'S' : pct >= 0.78 ? 'A' : pct >= 0.62 ? 'B' : 'C';
  return { n, total, max, pct, rank, dims };
}
