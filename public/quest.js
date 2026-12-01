// 裝備繪製在角色的同一個像素座標系；兩個欄位可獨立換裝。
const gear=[
 {name:'題眼羽毛筆',slot:'hand',art:'quill',x:10,y:3,rows:['....ww','...wyw','..www.','.wwy..','.wy...','ya....','a.....']},
 {name:'取材森林斗篷',slot:'coat',art:'cloak',x:2,y:6,rows:['..ggggg..','.gttytgg.','gtttyttgg','tttg.gttt','ggg...ggg']},
 {name:'段落卷軸',slot:'hand',art:'roll',x:10,y:5,rows:['.yyyy','awwwa','awppa','awwwa','awppa','ayyyy']},
 {name:'星語法袍',slot:'coat',art:'robe',x:2,y:6,rows:['..vvvvv..','.vypypvv.','vppvwvpvv','.pvvypvp.','.vvvvvvv.','vvypvpyvv']},
 {name:'校訂星杖',slot:'hand',art:'star',x:10,y:1,rows:['..y..','.ywy.','yywyy','.ywy.','..y..','..a..','..a..','..a..','..a..']}
];
gear.forEach(g=>{sprites[g.art]=g.rows});
function restoreGear(){db.items||=[];db.wear||={coat:null,hand:null};if(db.gearVersion)return;let n=db.history.length?5:r?Math.min(5,r.stage+(['clear','write','result'].includes(r.phase)?1:0)):0;for(let i=0;i<n;i++)award(i);db.gearVersion=1;save()}
function award(i){let g=gear[i];if(!db.items.includes(i))db.items.push(i);db.wear[g.slot]=i}
function drawGear(c,x,y,z){for(let slot of ['coat','hand']){let g=gear[db.wear[slot]];if(g)sprite(c,g.art,x+g.x*z,y+g.y*z,z)}}
function wardrobe(){let look=r?.skin??db.look??0;
let cards=gear.map((g,i)=>{let got=db.items.includes(i),on=db.wear[g.slot]===i;return '<article class="item '+(got?'':'locked')+'">'+icon(g.art)+'<div><b>'+g.name+'</b><small>'+(!got?'未收集 · 通過第 '+(i+1)+' 關':on?'已裝備':g.slot==='coat'?'衣著':'手持道具')+'</small></div>'+(got?btn(on?'卸下':'裝備','changeGear('+i+')'): '')+'</article>'}).join('');
modal('道具圖鑑 · '+db.items.length+' / 5','<div class="fitting">'+icon('hero',look)+'<div><b>勇者換裝</b><div>'+['翡翠','薔薇','星藍'].map((n,i)=>btn(n,'changeLook('+i+')',i===look?'active':'')).join('')+'</div></div></div>'+cards);icons()}
function refreshLook(){document.querySelectorAll('#screen canvas[data-icon="hero"]:not(.avatar canvas)').forEach(c=>c.dataset.skin=r?.skin??db.look??0);if($('.avatar')){skin=r?.skin??db.look??0;pickSkin()}icons();if($('.land'))landscape($('.land'));save();wardrobe()}
function changeLook(i){if(r)r.skin=i;db.look=i;refreshLook()}
function changeGear(i){if(!db.items.includes(i))return;let slot=gear[i].slot;db.wear[slot]=db.wear[slot]===i?null:i;refreshLook()}
function rewardCard(i){return '<div class="fitting reward">'+icon('hero',r.skin)+'<div><strong>'+gear[i].name+'</strong><p>'+(db.wear[gear[i].slot]===i?'勇者已裝備':'已收進圖鑑')+'　'+btn('自由換裝','wardrobe()')+'</p></div></div>'}
// 每關的小動畫取用當前題目的詞句，並提供減少動態效果的靜態版本。
function stageFilm(i){let t=T();let art=[['pen','book'],['chest','scroll'],['scroll','scroll'],['wand','book'],['ghost','pen']][i];let labels=[[t.title,t.key],[t.when,t.where],['開頭','經過','結尾'],['我感覺到……',t.organ],[t.typo,t.word]][i];return '<div class="film film'+i+'" aria-label="'+['羽毛筆標出題眼','寶箱送出素材','段落依序排列','魔杖點亮感官','修正錯字擊退怪物'][i]+'"><div class="actors">'+icon(art[0])+icon(art[1])+'</div><div class="filmwords">'+labels.map(s=>'<b>'+esc(s)+'</b>').join('')+'</div></div>'}
function hintControl(){return btn('✦ 給我一個提示','studentHint()','hint')+'<p id="clue" class="msg" aria-live="polite"></p>'}
function studentHint(){let s;if(r.phase==='write'){let n=countText(r.draft);s=n<minChars(r.grade)/3?'從素材寶箱挑出時間、地點和人物，再寫下最先發生的事。':n<minChars(r.grade)*2/3?'回到故事最重要的一刻。你看見什麼？聽見什麼？當時做了什麼決定？':n<minChars(r.grade)?'再加入一句說出口的話，或是你的心情，字數就快達標了。':'讀讀最後一段：這次經歷讓你有什麼改變？'}else{let q=tasks()[r.q];s=q.h||(q.sort?'先找交代背景的卡片，再找事情改變的地方，最後讀出作者的感受。':q.author?'試著用「我聽見……」或「摸起來……」開頭，補上一個具體細節。':'想像自己真的在現場，選一張你最想寫進故事的素材卡。')}$('#clue').textContent=s}
function coinStart(){let button=$('.hero button');if(!button||button.disabled)return;button.disabled=true;let wrap=document.createElement('div');wrap.className='coinfilm';wrap.setAttribute('role','status');wrap.innerHTML='<div class="machine"><i>◆</i><span></span><b>CREDIT 01</b></div>';$('.hero').append(wrap);tone();setTimeout(()=>{if(!wrap.isConnected)return;wrap.remove();if(r)resume();else setup()},matchMedia('(prefers-reduced-motion: reduce)').matches?180:1050)}
