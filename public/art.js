// 共用像素色盤與圖示。每個字元代表一格像素。
const pal={o:'#211932',p:'#554171',v:'#8870a0',w:'#fff0c5',y:'#ffd36d',a:'#d58a56',r:'#e26b86',d:'#874c67',g:'#74dbab',t:'#40867f',b:'#709eca',n:'#334a70',s:'#dbc2cd'};
const sprites={
book:['..oooo..oooo..','.oggggooggggo.','ogwwwgoogwwwwg','ogggwgoogwggwg','ogwgwgoogwwwgg','ogggggoogggggg','opppppyypppppo','.oooooooooooo.'],
pen:['..........oo..','.........oyyo.','........oywao.','.......oyyao..','......oyyao...','.....oyyao....','....oyyao.....','...owwao......','..ooowo.......','.ooo..........'],
chest:['...oooooooo...','..oaayyaaaao..','.oaayyyayyaaao','.oyyyyyyyyyyyo','.oaaaoooyaaaao','.orrrywyyrrrro','.odddoyooddddo','.oyyyyyyyyyyyo','..oooooooooo..'],
scroll:['...oooooooooo.','..oywwwwwwayyo','..oyppppwwaoyo','..oywwwwwwaoo.','..oypppwwwao..','..oywwwwwwao..','.ooyppppwwao..','oyywwwwwwwao..','.oooooooooo...'],
wand:['.......y......','......ywy..y..','...y.ywwwy....','....ywwwwwy...','.....ywwwy....','......ywyo....','.....oaoy.....','....ovao......','...ovao.......','..ovao........','.ooo..........'],
ghost:['....oooooo....','..oorrrrrroo..','.orrrwwrrrrro.','.orrroorrorro.','orrrroorrorrro','orrrrrrrrrrrro','orrrrrooorrroo','.orrrrrrrrrro.','.orroorroorro.','..oo..oo..oo..'],
hero:['....ooooo.....','...ogggggo....','..ogggggggo...','.oggggwwwwwo..','..oaaowowao...','..oaaawwao....','...oottttoo...','..ogggyyggao..','.oaggtyytgawo.','..ooottttooyo.','...onnonno.oo.','..oaaaoaaao...'],
slime:['....oooooo....','..ooggggggoo..','.ogwwgggggggo.','oggggooggoggg o'.replace(/ /g,''),'oggggggggggggo','.otttttttttto.','..oooooooooo..']};
function sprite(c,k,x,y,z=1,skin=0){let arr=sprites[k]||sprites.book;arr.forEach((row,j)=>[...row].forEach((v,i)=>{if(pal[v]){c.fillStyle=k==='hero'&&v==='g'?[pal.g,pal.r,pal.b][skin]:pal[v];c.fillRect(x+i*z,y+j*z,z,z)}}));if(k==='hero')drawGear(c,x,y,z)}
function icons(){document.querySelectorAll('canvas[data-icon]').forEach(el=>{el.width=16;el.height=16;sprite(el.getContext('2d'),el.dataset.icon,1,2,1,+el.dataset.skin||0)})}
// 用固定亂數種子畫出遠山、書城屋頂、城堡磚面與前景草地。
function landscape(el,theme=0){el.width=540;el.height=174;let c=el.getContext('2d'),seed=102;function rnd(n){seed=(seed*1664525+1013904223)>>>0;return Math.floor(seed/4294967296*n)}function rect(x,y,w,h,col){c.fillStyle=col;c.fillRect(x,y,w,h)}function poly(pts,col){c.fillStyle=col;c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.fill()}
rect(0,0,540,174,'#292345');for(let i=0;i<125;i++){let x=rnd(540),y=rnd(120);rect(x,y,1,1,pal.v);if(i%14===0){rect(x-2,y,5,1,pal.w);rect(x,y-2,1,5,pal.w)}}for(let y=-15;y<=15;y++){let w=Math.floor(Math.sqrt(225-y*y));rect(385-w,27+y,2*w,1,pal.w)}for(let i=0;i<12;i++)rect(377+rnd(17),19+rnd(18),2+rnd(4),2,'#edccaa');
for(let l=0;l<2;l++){let pts=[[0,174]];for(let x=0;x<580;x+=8){let h=95+l*17+Math.sin(x*.04+l)*14+Math.sin(x*.13)*5;pts.push([x,Math.floor(h)])}poly([...pts,[570,174]],l?'#504568':'#403656')}
function tower(x,y,w,h){rect(x,y,w,h,'#9b8197');rect(x+w-5,y,5,h,'#675b78');for(let i=0;i<h/2;i++){rect(x+rnd(w-5),y+rnd(h),3,1,'#b299a6')}for(let j=0;j<h-6;j+=16){rect(x+w/2-2,y+5+j,4,7,'#3c304f');rect(x+w/2-1,y+6+j,1,4,pal.y)}rect(x-2,y-2,w+4,4,'#cab1bb');for(let i=0;i<w/2+4;i++){rect(x-4+i,y-3-i*1.5,w+8-i*2,2,i%4===0?'#aa5c7a':'#794963')}let top=y-4-(w/2+3)*1.5;rect(x+w/2,top-9,1,10,pal.w);rect(x+w/2+1,top-9,7,3,pal.r)}
tower(443,62,18,76);tower(476,80,17,55);tower(416,86,19,49);rect(425,98,55,36,'#8a728c');for(let x=424;x<483;x+=7)rect(x,94,4,7,'#a88f9e');tower(447,89,24,50);rect(454,119,10,19,'#302641');
for(let i=0;i<40;i++){let x=250+rnd(290),y=130+rnd(12),w=7+rnd(9);rect(x,y,w,13,'#8b7584');poly([[x-2,y],[x+w/2,y-7],[x+w+2,y]],'#84516d');rect(x+2,y+3,2,3,pal.y)}
for(let i=0;i<100;i++){let x=rnd(550),y=151+rnd(10),h=7+rnd(18);poly([[x-5,y],[x,y-h],[x+5,y]],'#294252');poly([[x-3,y-5],[x,y-h],[x+1,y-5]],'#456061')}
for(let x=0;x<540;x+=3){let y=Math.floor(154+Math.sin(x*.035)*3);rect(x,y,3,174-y,'#47384d');rect(x,y,3,3,'#83ad87');rect(x,y+3,3,3,'#466b61');if(rnd(3)===1)rect(x,y+8+rnd(9),3,2,'#685069')}sprite(c,'hero',302,119,3,r?.skin??db.look??0);sprite(c,'slime',366,143,1);for(let x of [279,349,399,508]){rect(x,149,1,7,pal.g);rect(x-1,147,3,3,pal.y)}}
