/* ============================================================================
 * مصحف التدبر — Main Application Logic
 * ============================================================================ */

/* The GitHub address shows the account name in the phone's microphone prompt, so it forwards to the Vercel address,
   carrying this browser's saved progress and settings along (localStorage belongs to one address). */
(()=>{const HOME="https://mushaf-tadabbur.vercel.app/";let leaving=false;
  try{
    if(/\.github\.io$/.test(location.hostname)&&window.top===window){const d={};
      for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith("mt_"))d[k]=localStorage.getItem(k)}
      const h=location.hash.slice(1),enc=Object.keys(d).length?btoa(unescape(encodeURIComponent(JSON.stringify(d)))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,""):"";
      leaving=true;document.documentElement.style.visibility="hidden";location.replace(HOME+(enc?"#mig="+enc+(h?"~"+h:""):(h?"#"+h:"")))}
    else if(location.hash.startsWith("#mig=")){const [enc,h]=location.hash.slice(5).split("~");
      const d=JSON.parse(decodeURIComponent(escape(atob(enc.replace(/-/g,"+").replace(/_/g,"/")))));
      const mine=+(JSON.parse(localStorage.getItem("mt_t")||"0")||0),theirs=+(JSON.parse(d.mt_t||"0")||0);
      /* keep whichever copy was used last */
      if(!localStorage.getItem("mt_t")||theirs>=mine){for(const k in d)if(k.startsWith("mt_"))localStorage.setItem(k,d[k]);sessionStorage.setItem("mt_migr","1")}
      history.replaceState(null,"",location.pathname+(h?"#"+h:""))}
  }catch(e){}
  if(leaving)throw new Error("redirect");
})();

const $=s=>document.querySelector(s);
const view=$("#view"), titleEl=$("#title");
const AR="٠١٢٣٤٥٦٧٨٩";let DIGW=(()=>{try{return JSON.parse(localStorage.getItem("mt_digits"))==="west"}catch(e){return false}})();
const an=n=>DIGW?String(n):String(n).replace(/\d/g,d=>AR[d]);
const esc=s=>s.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const store={get(k,d){try{const v=localStorage.getItem("mt_"+k);return v==null?d:JSON.parse(v)}catch(e){return d}},set(k,v){try{localStorage.setItem("mt_"+k,JSON.stringify(v))}catch(e){}}};
const cache={};
const tcache={};
async function loadTafsir(n,k){const id=k+n;if(!tcache[id]){tcache[id]=fetch("t"+k+"/"+n+".json").then(r=>{if(!r.ok)throw new Error("load");return r.json()});tcache[id].catch(()=>{delete tcache[id]})}return tcache[id]}
async function loadSurah(n){if(!cache[n]){const r=await fetch("s/"+n+".json");if(!r.ok)throw new Error("load");cache[n]=await r.json()}return cache[n]}

const ICON={
  tafsir:'<svg viewBox="0 0 24 24"><path d="M4 5h7a3 3 0 0 1 3 3v11a2 2 0 0 0-2-2H4z"/><path d="M20 5h-4a2 2 0 0 0-2 2"/><path d="M20 5v12h-6"/></svg>',
  mark:'<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
  play:'<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  stop:'<svg viewBox="0 0 24 24"><path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/></svg>',
  pause:'<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>',
  book:'<svg viewBox="0 0 24 24"><path d="M12 6c-2-1.5-5-2-8-1.5V19c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V4.5C17 4 14 4.5 12 6z"/><path d="M12 6v14.5"/></svg>',
  list:'<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>',
  next:'<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  prev:'<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  close:'<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  copy:'<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>'
};

/* ---------- Reading mode ---------- */
let mode=store.get("mode","ayat")==="pages"?"pages":"ayat";
let curPage=0,pendingFlash=null;
function updateModeBtn(){const b=$("#btnMode");if(!b)return;const pg=mode==="pages";
  b.innerHTML=pg?ICON.list:ICON.book;b.setAttribute("aria-pressed",String(pg));b.setAttribute("aria-label",pg?"عرض الآيات":"عرض الصفحات");b.title=pg?"عرض الآيات":"عرض الصفحات";
  document.querySelectorAll(".modeseg button").forEach(x=>x.setAttribute("aria-pressed",String(x.dataset.mode===mode)))}
function setMode(m){if(m===mode)return;mode=m;save("mode",m);updateModeBtn();
  if(player.s&&(curPage||current)){go(player.s,player.bas?1:player.v);return}
  if(curPage){const id=PG[curPage];const [s,v]=sv(id);location.hash="s"+s+"-"+v}
  else if(current){const el=[...document.querySelectorAll(".verse")].find(x=>x.getBoundingClientRect().bottom>90);const v=el?+el.dataset.v:1;go(current,v)}
}

/* ---------- Save: device + account ---------- */
const cloud={doc:null,busy:false,again:false,tm:null};
function save(k,v){store.set(k,v);store.set("t",Date.now());if(cloud.doc){clearTimeout(cloud.tm);cloud.tm=setTimeout(push,600)}}
function stateNow(){return {stop:stopAt||null,marks,mode,theme:store.get("theme",null),qsize,tab:store.get("tab","m"),order:store.get("order","asc"),pagesound:store.get("pagesound",true),gap:gapSec(),digits:store.get("digits","east"),goal:store.get("goal",2),hifz:HZ,stats:{days:ST.days,seen:ST.seen},t:store.get("t",0)}}
async function push(){if(!cloud.doc)return;if(cloud.busy){cloud.again=true;return}cloud.busy=true;
  try{await cloud.doc.set(stateNow())}catch(e){}
  cloud.busy=false;if(cloud.again){cloud.again=false;push()}}
function applyRemote(d){
  if(!d||(+d.t||0)<=store.get("t",0))return;
  stopAt=Array.isArray(d.stop)?d.stop:null;marks=Array.isArray(d.marks)?d.marks:[];
  store.set("stop",stopAt);store.set("marks",marks);if(d.mode==="pages"||d.mode==="ayat"){mode=d.mode;store.set("mode",mode);updateModeBtn()}store.set("theme",d.theme||null);store.set("tab",d.tab||"m");store.set("qsize",+d.qsize||1.75);store.set("t",+d.t);
  if(d.order)store.set("order",d.order);if(typeof d.pagesound==="boolean")store.set("pagesound",d.pagesound);if(+d.goal)store.set("goal",+d.goal);if(d.gap!==undefined)store.set("gap",+d.gap);if(d.digits){store.set("digits",d.digits);DIGW=d.digits==="west"}
  if(d.hifz&&typeof d.hifz==="object"){HZ=d.hifz;store.set("hifz",HZ)}
  if(d.stats&&d.stats.days){ST.days=d.stats.days;ST.seen=d.stats.seen||"";SEEN=decodeSeen(ST.seen);store.set("stats",ST)}
  applyTheme(d.theme||null);applySize(d.qsize);refreshUI();
}
function refreshUI(){
  if(curPage){updatePageStop();return}
  if(/^#marks/.test(location.hash)){renderMarks();return}if(/^#(stats|hifz|prefs)/.test(location.hash))return;
  if(!current){if(document.activeElement&&document.activeElement.id==="filter")return;renderHome();return}
  document.querySelectorAll(".verse").forEach(li=>{const v=+li.dataset.v;
    const st=isStop(current,v),mk=isMarked(current,v);li.classList.toggle("stopped",st);
    const sb=li.querySelector('[data-act="stop"]');if(sb){sb.classList.toggle("here",st);sb.setAttribute("aria-pressed",st)}
    const mb=li.querySelector('[data-act="mark"]');if(mb){mb.classList.toggle("saved",mk);mb.setAttribute("aria-pressed",mk);mb.querySelector("span").textContent=mk?"محفوظة":"علامة"}});
}
async function connectCloud(){
  let c=window.claude;for(let i=0;i<30&&!(c&&c.use);i++){await new Promise(r=>setTimeout(r,100));c=window.claude}
  if(!c||!c.use)return;
  try{
    const [db,user]=await Promise.all([c.use("db"),c.use("user")]);if(!db||!user)return;
    const id=await user.id();if(!id)return;
    cloud.doc=db.doc("data/users/"+id+"/reading");
    let synced=false;
    cloud.doc.onSnapshot(snap=>{
      const d=snap.exists?snap.data():null;
      if(d)applyRemote(d);
      if(!synced&&!snap.metadata.fromCache){synced=true;
        if(store.get("t",0)>(d?+d.t||0:0))push()}
    },()=>{cloud.doc=null});
  }catch(e){cloud.doc=null}
}

/* ---------- Theme ---------- */
function applyTheme(t){if(t)document.documentElement.setAttribute("data-theme",t);else document.documentElement.removeAttribute("data-theme");
  const dark=t?t==="dark":matchMedia("(prefers-color-scheme: dark)").matches;const mt=$("#mTheme");if(mt)mt.setAttribute("aria-checked",String(dark))}
applyTheme(store.get("theme",null));
$("#btnMode").onclick=()=>setMode(mode==="pages"?"ayat":"pages");

/* ---------- Font size ---------- */
let qsize=1.75;applySize(store.get("qsize",1.75));
function applySize(v){qsize=Math.min(2.8,Math.max(1.3,+(+v||1.75).toFixed(2)));document.documentElement.style.setProperty("--qsize",qsize+"rem")}
function setSize(d){applySize(qsize+d);save("qsize",qsize)}

/* ---------- Bookmarks ---------- */
let marks=store.get("marks",[]);
const isMarked=(s,v)=>marks.some(m=>m[0]===s&&m[1]===v);
function toggleMark(s,v){marks=isMarked(s,v)?marks.filter(m=>!(m[0]===s&&m[1]===v)):[[s,v],...marks].slice(0,30);save("marks",marks)}

/* ---------- Stop point (one only) ---------- */
let stopAt=store.get("stop",null);
const isStop=(s,v)=>!!stopAt&&stopAt[0]===s&&stopAt[1]===v;
let tt=null;function toast(msg){const t=$("#toast");t.textContent=msg;t.classList.add("show");clearTimeout(tt);tt=setTimeout(()=>t.classList.remove("show"),1800)}

/* ---------- Home ---------- */
/* the memorization entry on the home page: continue the surah being learned, or start */
function hifzHome(){const c=hzCur();
  if(c){const N=META[c-1][4],L=hzLearned(c,N);
    return `<button class="continue learn" type="button" id="homeHifz" data-s="${c}"><span class="ic">${ICO.recite}</span><div><b>واصل الحفظ</b><span>سورة ${META[c-1][1]} · حفظتَ ${an(L)} من ${an(N)} آية</span><i class="bar"><i style="width:${Math.round(L/N*100)}%"></i></i></div><span class="go">‹</span></button>`}
  return `<button class="continue learn" type="button" id="homeHifz"><span class="ic">${ICO.recite}</span><div><b>ابدأ الحفظ</b><span>اختر سورة: استمع، ثم سمّع من حفظك</span></div><span class="go">‹</span></button>`}
function renderHome(){
  titleEl.textContent="";document.title="مصحف التدبر";curPage=0;
  const last=stopAt;
  const lastHtml=last&&last[0]===0?`<button class="continue" type="button" data-page="${last[1]}">
      <div><b>أكمل من حيث توقفت</b><span>الصفحة ${an(last[1])}، سورة ${META[sv(PG[last[1]])[0]-1][1]}</span></div><span class="go">‹</span></button>`:
    last?`<button class="continue" type="button" data-go="${last[0]}-${last[1]}">
      <div><b>أكمل من حيث توقفت</b><span>سورة ${META[last[0]-1][1]}، الآية ${an(last[1])}</span></div><span class="go">‹</span></button>`:
    `<button class="continue" type="button" data-go="1-1"><div><b>ابدأ القراءة</b><span>سورة الفاتحة، الآية ${an(1)}</span></div><span class="go">‹</span></button>`;
  const ORN='<svg class="orn" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 2l5.3 5.9 7.4.8.8 7.4L39.4 20l-5.9 5.3-.8 7.4-7.4.8L20 39.4l-5.3-5.9-7.4-.8-.8-7.4L.6 20l5.9-5.3.8-7.4 7.4-.8z" fill="none" stroke="var(--gold)" stroke-width="1.2"/><path d="M20 9l3 4.3 5 1-3.4 4 .6 5.2L20 21.4l-5.2 2.1.6-5.2-3.4-4 5-1z" fill="var(--gold)"/></svg>';
  view.innerHTML=`<section class="cover"><div class="wrap"><div class="frame"><div class="frame-in">
      ${ORN}<h1>القرآن الكريم</h1><p class="purpose">اقرأ القرآن واحفظه</p><p>استمع، ثم سمّع من حفظك والتطبيق يصحّح لك، وتدبّر كل آية بتفسيرها.</p>
      ${hifzHome()}
      ${lastHtml}
      ${STANDALONE&&listenAt?`<button class="resume" type="button" id="resumeBtn"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg><div><b>استئناف الاستماع</b><span>سورة ${META[listenAt[0]-1][1]}، الآية ${an(listenAt[1])}، ${reciter.name}</span></div></button>`:""}
      <div class="stats"><div><b>${an(114)}</b>سورة</div><div><b>${an(6236)}</b>آية</div><div><b>${an(3)}</b>تفاسير</div></div>
    </div></div></div></section>
    <div class="wrap">
    <div class="modeseg" role="group" aria-label="طريقة القراءة"><button type="button" data-mode="ayat" aria-pressed="${mode==="ayat"}">آية بآية</button><button type="button" data-mode="pages" aria-pressed="${mode==="pages"}">صفحات المصحف</button></div>
    ${STANDALONE?`<label class="srec" for="hreciter"><span>القارئ</span><select id="hreciter">${reciterOptions()}</select></label>`:""}
    <details class="juzbox" id="juzbox"><summary class="seclabel">الأجزاء<span class="chev" aria-hidden="true"></span></summary>
    <div class="juzs">${JZ.slice(1).map((id,j)=>{const [s,v]=sv(id);return `<button type="button" data-go="${s}-${v}" title="الجزء ${an(j+1)}">${an(j+1)}</button>`}).join("")}</div></details>
    <input class="filter" id="filter" type="search" placeholder="ابحث عن سورة بالاسم أو الرقم" autocomplete="off">
    <div class="seclabel">فهرس السور<button class="ordbtn" type="button" id="ordBtn" aria-label="عكس ترتيب السور"><svg viewBox="0 0 24 24"><path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/></svg>${store.get("order","asc")==="desc"?"من الناس":"من الفاتحة"}</button></div>
    <ul class="list" id="slist"></ul>
    <p class="src">النص: الرسم العثماني من موسوعة القرآن الكريم (quranenc.com)، التفاسير: الميسر، السعدي، ابن كثير</p>
  </div>`;
  const ul=$("#slist");
  const LIST=store.get("order","asc")==="desc"?META.slice().reverse():META;
  const draw=f=>{const nf=norm(f||"");ul.innerHTML=LIST.filter(m=>!f||String(m[0])===f.trim()||norm(m[1]).includes(nf)||m[2].toLowerCase().includes(f.toLowerCase())).map(m=>
    `<li><button class="srow" type="button" data-go="${m[0]}-1"><span class="num"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 2l5.3 5.9 7.4.8.8 7.4L39.4 20l-5.9 5.3-.8 7.4-7.4.8L20 39.4l-5.3-5.9-7.4-.8-.8-7.4L.6 20l5.9-5.3.8-7.4 7.4-.8z"/></svg><b>${an(m[0])}</b></span>
      <span><span class="sname">سورة ${m[1]}</span><br><span class="smeta">${m[3]==="meccan"?"مكية":"مدنية"}، ${an(m[4])} آية</span></span>
      <span class="lat">${m[2]}</span></button></li>`).join("")};
  draw("");
  $("#filter").addEventListener("input",e=>draw(e.target.value));
  document.querySelectorAll(".modeseg button").forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
  const hr=$("#hreciter");if(hr)hr.onchange=()=>setReciter(hr.value);
  $("#ordBtn").onclick=()=>{save("order",store.get("order","asc")==="desc"?"asc":"desc");const y=scrollY;renderHome();scrollTo(0,y)};
  const hh=$("#homeHifz");if(hh)hh.onclick=()=>{if(hh.dataset.s)hzContinue(+hh.dataset.s);else location.hash="hifz"};
  const rb=$("#resumeBtn");if(rb)rb.onclick=()=>{const [s,v]=listenAt;playVerse(s,v);go(s,v)}; /* resumes with the reciter chosen now */
  window.scrollTo(0,0);
}

/* ---------- Audio (verse by verse, EveryAyah.com — powered by audio-engine.js) ---------- */
const STANDALONE=(()=>{try{return window.top===window}catch(e){return false}})();
const RECITERS=window.MushafAudio.RECITERS;
const GAPS=window.MushafAudio.GAPS;
let reciter=RECITERS.find(r=>r.id===store.get("reciter","ghamdi"))||RECITERS[0];
let listenAt=store.get("listen",null);
const PAUSE_I='<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="3.5" height="14" rx="1"/><rect x="14" y="5" width="3.5" height="14" rx="1"/></svg>';
const PLAY_I='<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';

const loopOn=()=>!!store.get("plloop",false);
const gapSec=()=>{const g=+store.get("gap",0);return GAPS.includes(g)?g:0};
const gapLabel=g=>g?`${anD(String(g))} ث`:"بلا فاصل";
const basAttr=n=>STANDALONE?` data-bas="${n}" role="button" tabindex="0" aria-label="استمع من البسملة"`:"";

/* What follows the verse now playing: the next verse, the next surah (with its basmala), or nothing */
function nextOf(s,v,bas){
  if(bas)return {s,v:1};
  if(v<META[s-1][4])return {s,v:v+1};
  if(s>=114)return null;
  return {s:s+1,v:1,bas:s+1!==9};
}
/* after the last verse: loop the same surah (from its basmala) when the loop is on */
function nextPlay(s,v,bas){
  const nx=nextOf(s,v,bas);
  if(loopOn()&&!bas&&(!nx||nx.s!==s))return {s,v:1,bas:s!==1&&s!==9};
  return nx;
}

const audioEngine=window.MushafAudio.createAudioEngine({
  standalone:STANDALONE,
  getReciter:()=>reciter,
  getGapSec:gapSec,
  getNextPlay:nextPlay,
  getSurahName:s=>META[s-1][1],
  getSurahVerseCount:s=>META[s-1][4],
  onVerseListened:(s,v)=>recordListen(s,v),
  onSaveListenPos:(s,v,reciterId)=>{listenAt=[s,v,reciterId];store.set("listen",listenAt)},
  onSyncView:(ns,nv)=>{
    if(curPage){const np=pageOf(ns,nv);if(np!==curPage)location.replace("#p"+np)}
    else if(current&&ns!==current){location.hash="s"+ns+"-"+nv}
  },
  onMarkPlaying:()=>markPlaying(),
  onUIUpdate:()=>updatePlayerBar(),
  onClearUI:()=>{clearPlayingUI();updatePlayerBar()},
  onComplete:()=>toast("صدق الله العظيم"),
  onError:msg=>toast(msg)
});

const player=audioEngine.state;
const audioPaused=()=>audioEngine.isPaused();
const playVerse=(s,v,opt)=>audioEngine.playVerse(s,v,opt);
const playFrom=(s,v)=>audioEngine.playFrom(s,v);
const playQueue=(items,onStep,onDone)=>audioEngine.playQueue(items,onStep,onDone);
const togglePause=()=>audioEngine.togglePause();
const stopAudio=()=>audioEngine.stop();
const msState=()=>audioEngine.updateMediaSessionState();

(function initPlayerBar(){
  $("#plToggle").onclick=()=>togglePause();
  $("#plLoop").onclick=()=>{const on=!loopOn();store.set("plloop",on);updateGapBtn();toast(on?"ستُعاد السورة عند انتهائها":"تنتقل التلاوة إلى السورة التالية")};
  $("#plStop").onclick=()=>stopAudio();
  $("#plGap").onclick=()=>{const i=GAPS.indexOf(gapSec());const g=GAPS[(i+1)%GAPS.length];save("gap",g);updateGapBtn();toast("الفاصل بين الآيات: "+gapLabel(g))};
})();

function reciterOptions(){return RECITERS.map(r=>`<option value="${r.id}"${r.id===reciter.id?" selected":""}>${r.name}</option>`).join("")}
function setReciter(id){
  reciter=RECITERS.find(r=>r.id===id)||RECITERS[0];
  store.set("reciter",reciter.id);
  const rbs=$("#resumeBtn span");
  if(rbs&&listenAt)rbs.textContent=`سورة ${META[listenAt[0]-1][1]}، الآية ${an(listenAt[1])}، ${reciter.name}`;
  document.querySelectorAll("#hreciter").forEach(x=>x.value=reciter.id);
  toast("القارئ: "+reciter.name);
  audioEngine.setReciter(reciter);
}
function showPlayer(on){
  const bar=$("#player");if(bar.hidden===!on)return;
  bar.hidden=!on;
  document.documentElement.style.setProperty("--pl",on?bar.offsetHeight+"px":"0px");
  if(curPage)fitPage();
}
function updateGapBtn(){
  const b=$("#plGap");if(b)b.querySelector("span").textContent=gapLabel(gapSec());
  const l=$("#plLoop");if(l){const on=loopOn();l.setAttribute("aria-pressed",String(on));l.querySelector("span").textContent=on?"تكرار السورة":"السورة التالية";l.hidden=!!player.queue}
}
function updatePlayerBar(){
  updateGapBtn();msState();
  const pp=$("#pplay");
  if(pp&&curPage){const on=player.s&&pageOf(player.s,player.v)===curPage;pp.innerHTML=on&&!audioPaused()?ICON.pause:ICON.play;pp.classList.toggle("here",!!on)}
  if(!player.s){showPlayer(false);return}
  showPlayer(true);
  $("#plWho").textContent=reciter.name;
  $("#plWhat").textContent=`${META[player.s-1][1]}، الآية ${an(player.v)}`;
  const paused=audioPaused();
  $("#plToggle").innerHTML=paused?PLAY_I:PAUSE_I;
  $("#plToggle").setAttribute("aria-label",paused?"متابعة":"إيقاف مؤقت");
}
function clearPlayingUI(){
  document.querySelectorAll(".vb.playing").forEach(b=>{b.classList.remove("playing");b.setAttribute("aria-pressed","false");b.innerHTML=ICON.play+"<span>استماع</span>"});
  document.querySelectorAll(".verse.reading,.pv.reading,.hzv.reading,.basmala.reading").forEach(x=>x.classList.remove("reading"));
}
function markPlaying(){
  clearPlayingUI();updatePlayerBar();if(!player.s)return;
  if(player.bas){const bm=document.querySelector(`.basmala[data-bas="${player.s}"]`);if(bm)bm.classList.add("reading");return}
  document.querySelectorAll(`.hzv[data-sv="${player.s}:${player.v}"]`).forEach(x=>x.classList.add("reading"));
  if(curPage){
    document.querySelectorAll(`.pv[data-sv="${player.s}:${player.v}"]`).forEach(el=>el.classList.add("reading"));
    const sb=document.querySelector('#sheet [data-act="play"]');
    if(sb&&sheetAt&&sheetAt[0]===player.s&&sheetAt[1]===player.v){sb.classList.add("playing");sb.setAttribute("aria-pressed","true");sb.innerHTML=ICON.pause+"<span>إيقاف</span>"}
    return;
  }
  if(current!==player.s)return;
  const li=document.getElementById("v"+player.v);if(!li)return;
  li.classList.add("reading");
  const b=li.querySelector('[data-act="play"]');if(b){b.classList.add("playing");b.setAttribute("aria-pressed","true");b.innerHTML=ICON.pause+"<span>إيقاف</span>"}
  const r=li.getBoundingClientRect(),pl=$("#player").offsetHeight||0;
  if(r.top<70||r.bottom>innerHeight-pl)li.scrollIntoView({block:"center",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
}
/* ---------- Reader ---------- */
let current=0, observer=null;
function mountTafsir(box,n,i){
    box.className="tafsir";
    const cur="m";
    box.innerHTML=`<div class="tabs" role="tablist">${TAFS.map(t=>`<button class="tab" role="tab" type="button" data-k="${t.k}" aria-selected="${t.k===cur}" title="${t.desc}">${t.name}</button>`).join("")}</div><div class="tbody"></div>`;
    let req=0;
    const show=async k=>{box.querySelectorAll(".tab").forEach(x=>x.setAttribute("aria-selected",x.dataset.k===k));
      const body=box.querySelector(".tbody"),d=TAFS.find(t=>t.k===k),my=++req;
      if(!tcache[k+n])body.innerHTML=`<div class="loading" style="padding:20px 0">جارٍ تحميل تفسير ${d.name}…</div>`;
      let arr;try{arr=await loadTafsir(n,k)}catch(e){if(my===req)body.innerHTML=`<div class="note">تعذّر تحميل التفسير. تحقّق من الاتصال ثم أعد المحاولة.</div>`;return}
      if(my!==req)return;
      const {v:txt,note}=getTafsir(arr,k,i);
      body.innerHTML=`<div class="note">${d.name}: ${d.desc}.${note?" "+note:""}</div>`+fmtTafsir(txt);body.scrollTop=0};
    box.querySelector(".tabs").onclick=e2=>{const t=e2.target.closest(".tab");if(t)show(t.dataset.k)};
    show(cur);
}
function fmtTafsir(t){
  let h=esc(t);
  h=h.replace(/\[\[(.*?)\]\]/gs,'<span class="fn">[$1]</span>');
  h=h.replace(/﴿(.*?)﴾/gs,'<span class="q">﴿$1﴾</span>');
  return h;
}
function getTafsir(arr,key,i){
  let v=arr[i],note="";
  if(typeof v==="number"){note=`هذا التفسير يشمل هذه الآية مع الآية ${an(v+1)} (نفس النص).`;v=arr[v]}
  if(!v){let j=i-1;while(j>=0&&(!arr[j]||typeof arr[j]==="number")){j--}
    if(j>=0){note=`تفسير هذه الآية مذكور ضمن تفسير الآية ${an(j+1)}.`;v=arr[j]}else v="لا يوجد تفسير لهذه الآية في هذا المصدر."}
  if(key==="k"&&i===0)note=(note?note+" ":"")+"قد يتضمن تفسير الآية الأولى مقدمة السورة.";
  return {v,note};
}
async function renderSurah(n,target){
  if(current!==n||!$("#verses")){
    if(player.s&&player.s!==n)stopAudio();
    curPage=0;closeSheet();
    current=n;const m=META[n-1];titleEl.textContent="سورة "+m[1];document.title="سورة "+m[1]+" · مصحف التدبر";
    view.innerHTML=`<div class="wrap"><div class="loading">جارٍ تحميل السورة…</div></div>`;
    let data;try{data=await loadSurah(n)}catch(e){view.innerHTML=`<div class="wrap"><div class="loading">تعذّر تحميل السورة. تحقّق من الاتصال ثم أعد المحاولة.</div></div>`;return}
    if(current!==n)return;
    const bas=(n!==1&&n!==9)?`<div class="basmala"${basAttr(n)}>بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ</div>`:"";
    view.innerHTML=`<div class="wrap">
      <div class="shead"><div class="cartouche"><i></i>سورة ${m[1]}<i></i></div><div class="smeta">${m[3]==="meccan"?"مكية":"مدنية"}، ${an(m[4])} آية، ترتيبها ${an(n)}</div></div>
      <div class="tools"><button class="vb" type="button" id="fminus" aria-label="تصغير الخط">أ−</button><button class="vb" type="button" id="fplus" aria-label="تكبير الخط">أ+</button></div>
      ${stopAt&&stopAt[0]===n&&stopAt[1]>1?`<div class="jump"><button class="vb" type="button" data-go="${n}-${stopAt[1]}">${ICON.stop}انتقل إلى موضع توقفك، الآية ${an(stopAt[1])}</button></div>`:""}
      ${bas}
      <ol class="verses" id="verses">${data.v.map((t,i)=>`<li class="verse${isStop(n,i+1)?" stopped":""}" id="v${i+1}" data-v="${i+1}">
        <span class="stoptag">${ICON.stop.replace('<svg','<svg width="12" height="12" stroke="currentColor" fill="currentColor"')}توقفت هنا</span>
        <p class="qtext">${esc(t)} <span class="ayn">﴿${an(i+1)}﴾</span></p>
        <div class="vbar">
          <button class="vb" type="button" data-act="tafsir" aria-expanded="false">${ICON.tafsir}تفسير</button>
          <button class="vb${isMarked(n,i+1)?" saved":""}" type="button" data-act="mark" aria-pressed="${isMarked(n,i+1)}">${ICON.mark}<span>${isMarked(n,i+1)?"محفوظة":"علامة"}</span></button>
          <button class="vb${isStop(n,i+1)?" here":""}" type="button" data-act="stop" aria-pressed="${isStop(n,i+1)}">${ICON.stop}<span>توقفت هنا</span></button>
          ${STANDALONE?`<button class="vb" type="button" data-act="play" aria-pressed="false">${ICON.play}<span>استماع</span></button>`:`<a class="vb" href="https://quran.com/${n}/${i+1}" target="_blank" rel="noopener">${ICON.play}استماع</a>`}
          <button class="vb" type="button" data-act="copy">${ICON.copy}نسخ</button>
        </div></li>`).join("")}</ol>
      <div class="pager">
        ${n<114?`<button class="next" type="button" data-go="${n+1}-1"><small>السورة التالية ←</small><b>${META[n][1]}</b></button>`:""}
        ${n>1?`<button class="prev" type="button" data-go="${n-1}-1"><small>→ السورة السابقة</small><b>${META[n-2][1]}</b></button>`:""}
      </div></div>`;
    $("#fminus").onclick=()=>setSize(-.15);$("#fplus").onclick=()=>setSize(.15);
    $("#verses").addEventListener("click",e=>onVerseClick(e,n,data));
    markPlaying();
  }
  const el=document.getElementById("v"+(target||1));
  if(target&&target>1&&el){el.scrollIntoView({block:"start"});el.classList.add("flash");setTimeout(()=>el.classList.remove("flash"),1600)}
  else window.scrollTo(0,0);
}
function onVerseClick(e,n,data){
  const b=e.target.closest("[data-act]");if(!b)return;
  const li=b.closest(".verse");const v=+li.dataset.v;const i=v-1;
  if(b.dataset.act==="mark"){toggleMark(n,v);const on=isMarked(n,v);b.classList.toggle("saved",on);b.setAttribute("aria-pressed",on);b.querySelector("span").textContent=on?"محفوظة":"علامة"}
  if(b.dataset.act==="play"){if(player.s===n&&player.v===v)stopAudio();else playFrom(n,v);return}
  if(b.dataset.act==="stop"){
    document.querySelectorAll(".verse.stopped").forEach(x=>x.classList.remove("stopped"));
    document.querySelectorAll('.vb.here').forEach(x=>{x.classList.remove("here");x.setAttribute("aria-pressed","false")});
    if(isStop(n,v)){stopAt=null;save("stop",null);toast("تم حذف موضع التوقف")}
    else{stopAt=[n,v];save("stop",stopAt);li.classList.add("stopped");b.classList.add("here");b.setAttribute("aria-pressed","true");
      toast(`حُفظ موضع توقفك: ${META[n-1][1]} ${an(v)}`)}
    return}
  if(b.dataset.act==="copy"){const txt=`${data.v[i]} ﴿${an(v)}﴾ [${META[n-1][1]}: ${an(v)}]`;const lbl=b.lastChild;
    const done=()=>{lbl.textContent="نُسخت";setTimeout(()=>lbl.textContent="نسخ",1400)};
    try{navigator.clipboard.writeText(txt).then(done,()=>{})}catch(err){}}
  if(b.dataset.act==="tafsir"){
    let box=li.querySelector(".tafsir");
    if(box){box.remove();b.setAttribute("aria-expanded","false");return}
    b.setAttribute("aria-expanded","true");
    box=document.createElement("div");li.appendChild(box);mountTafsir(box,n,i);
  }
}

/* ---------- Page (mushaf) view ---------- */
let swipeDir=0;
const QL=["","ربع الحزب","نصف الحزب","ثلاثة أرباع الحزب"];
/* ---------- Madinah mushaf (KFGQPC page fonts V1, 15 lines exactly as printed) ---------- */
const qpcOn=()=>store.get("pfont","app")==="madinah";
const QPC={lay:{},font:{}};
/* on the Claude link the page fonts are packed 20 per file (the link holds a limited number of files) */
let QIDX=null;const QBIN={};
function qbFont(name,url){const m=url.match(/p(\d{3})\.woff2$/);
  if(!m)return new FontFace(name,`url(${url.replace("qf/","qb/")}) format("woff2")`,{display:"block"});
  const p=+m[1];return (async()=>{QIDX=QIDX||fetch("qb/idx.json").then(r=>r.json());const [b,o,l]=(await QIDX)[p];
    QBIN[b]=QBIN[b]||fetch(`qb/b${String(b).padStart(2,"0")}.txt`).then(r=>{if(!r.ok)throw 0;return r.text()}).then(t=>{const bin=atob(t.trim()),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return u.buffer});
    return new FontFace(name,(await QBIN[b]).slice(o,o+l),{display:"block"})})()}
function qpcFont(name,url){if(QPC.font[name])return QPC.font[name];
  if(!STANDALONE){QPC.font[name]=Promise.resolve(qbFont(name,url)).then(f=>f.load()).then(x=>{document.fonts.add(x);return true}).catch(()=>{delete QPC.font[name];return false});return QPC.font[name]}
  const f=new FontFace(name,`url(${url}) format("woff2")`,{display:"block"});
  QPC.font[name]=f.load().then(x=>{document.fonts.add(x);return true}).catch(()=>{delete QPC.font[name];return false});return QPC.font[name]}
qpcFont("qbsml","qf/bsml.woff2");
/* on the Claude link all the page layouts come in one file */
let QALL=null;async function qpcLayout(p){if(QPC.lay[p])return QPC.lay[p];
  if(!STANDALONE){QALL=QALL||fetch("m1/all.json").then(r=>{if(!r.ok)throw new Error("layout");return r.json()});try{const all=await QALL;return QPC.lay[p]=all[p-1]}catch(e){QALL=null;throw e}}const r=await fetch(`m1/${String(p).padStart(3,"0")}.json`);if(!r.ok)throw new Error("layout");return QPC.lay[p]=await r.json()}
/* page data + its font; the next pages are fetched in the background so turning is instant */
async function qpcPage(p){const [lay,ok]=await Promise.all([qpcLayout(p),qpcFont("qpc"+p,`qf/p${String(p).padStart(3,"0")}.woff2`)]);if(!ok)throw new Error("font");
  setTimeout(()=>{[p+1,p-1,p+2].forEach(n=>{if(n>=1&&n<=604){qpcLayout(n).catch(()=>{});qpcFont("qpc"+n,`qf/p${String(n).padStart(3,"0")}.woff2`)}})},400);return lay}
function qpcHtml(p,lay){let h="";
  for(const l of lay.l){
    if(l.h){h+=`<div class="ql qh"><span class="cartouche"><i></i>سورة ${META[l.h-1][1]}<i></i></span></div>`;continue}
    if(l.b){const s=(lay.l[lay.l.indexOf(l)+1]||{}).w;const su=s&&s[0]?+s[0][0].split(":")[0]:0;h+=`<div class="ql qb"><span class="basmala qbs"${su?basAttr(su):""}>${esc(l.b)}</span></div>`;continue}
    h+=`<div class="ql qt">`+l.w.map(([k,ws])=>{const [a,b]=k.split(":").map(Number);const st=isStop(a,b)?" stopped":"";
      return ws.map(w=>`<span class="pv qw${st}" data-sv="${k}">${esc(w)}</span>`).join("")}).join("")+`</div>`}
  return `<div class="qpage${p<=2?" opening":""}" style="font-family:qpc${p},serif">${h}</div>`}
/* size the 15 lines to the page: same line height for all, width set by the widest line */
function fitQPC(){const body=$("#pbody"),qp=body&&body.querySelector(".qpage");if(!qp)return;
  const open=qp.classList.contains("opening"),lines=[...qp.querySelectorAll(".ql")],n=open?lines.length+3:Math.max(15,lines.length),H=body.clientHeight,W=body.clientWidth*(open?.78:1);
  qp.classList.add("measure");qp.style.fontSize="40px";let max=1;qp.querySelectorAll(".qt").forEach(l=>{max=Math.max(max,l.scrollWidth)});qp.classList.remove("measure");
  const lh=H/n,fs=Math.min(40*W/max*.985,lh/1.62);qp.style.fontSize=fs.toFixed(2)+"px";qp.style.setProperty("--lh",lh.toFixed(2)+"px");
  /* short lines (end of a surah, first pages) stay centered with natural spacing */
  qp.querySelectorAll(".qt").forEach(l=>{l.classList.toggle("short",open||l.scrollWidth<W*.72)})}
async function renderPage(p){
  p=Math.max(1,Math.min(604,p));
  if(current)current=0;
  const first=PG[p],last=PG[p+1]-1;const [s1]=sv(first),[s2]=sv(last);
  curPage=p;document.documentElement.classList.add("pagemode");
  titleEl.textContent="الصفحة "+an(p);document.title="الصفحة "+p+" · مصحف التدبر";
  if(!$("#mpage"))view.innerHTML=`<div class="wrap"><div class="loading">جارٍ تحميل الصفحة…</div></div>`;
  const need=[];for(let s=s1;s<=s2;s++)need.push(s);
  let qlay=null;if(qpcOn()){try{qlay=await qpcPage(p)}catch(e){qlay=null}}
  let datas=[];if(!qlay){try{datas=await Promise.all(need.map(loadSurah))}catch(e){view.innerHTML=`<div class="wrap"><div class="loading">تعذّر تحميل الصفحة. تحقّق من الاتصال ثم أعد المحاولة.</div></div>`;return}}
  else need.forEach(s=>loadSurah(s).catch(()=>{})); /* verse text for the sheet, copy, search */
  if(curPage!==p)return;
  const juz=juzOf(first),q=idxLE(HQ,first),hizb=Math.ceil(q/4);
  let qMark="";for(let k=q;k<HQ.length&&HQ[k]<=last;k++){if(HQ[k]>=first&&HQ[k]>1&&(k-1)%4){qMark=QL[(k-1)%4];}}
  let html="",open=false;
  if(qlay)html=qpcHtml(p,qlay);
  else for(let id=first;id<=last;id++){
    const [s,v]=sv(id);const data=datas[s-s1];
    if(v===1){if(open){html+="</p>";open=false}
      html+=`<div class="psura"><div class="cartouche"><i></i>سورة ${META[s-1][1]}<i></i></div>${(s!==1&&s!==9)?`<div class="basmala"${basAttr(s)}>بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ</div>`:""}</div>`}
    if(!open){html+='<p class="ptext">';open=true}
    const k=HQ.indexOf(id);const rub=(k>1)?'<span class="rub" aria-label="'+(QL[(k-1)%4]||"بداية الحزب")+'">۞</span>':"";
    html+=`${rub}<span class="pv${isStop(s,v)?" stopped":""}" data-sv="${s}:${v}" tabindex="0" role="button" aria-label="الآية ${an(v)}، اضغط مطولًا للخيارات">${esc(data.v[v-1])} <span class="ayn">﴿${an(v)}﴾</span></span> `;
  }
  if(open)html+="</p>";
  view.innerHTML=`<div class="wrap pview">
    <article class="mpage${swipeDir>0?" in-next":swipeDir<0?" in-prev":""}" id="mpage"><div class="mpage-in">
      <header class="phead"><span class="ps">سورة ${META[s1-1][1]}</span><span class="pj">الجزء <b>${an(juz)}</b>، الحزب <b>${an(hizb)}</b>${qMark?`، <b>۞ ${qMark}</b>`:""}</span></header>
      <div class="pbody${qlay?" isqpc":""}" id="pbody">${qlay?html:`<div class="pinner">${html}</div>`}</div>
      <footer class="pfoot">
        <button class="parrow" type="button" data-page="${p-1}" aria-label="الصفحة السابقة" ${p<=1?"disabled":""}>${ICON.prev}</button>
        <div class="pmid">${STANDALONE?`<button class="ribbon pplay" type="button" id="pplay" aria-label="استمع إلى الصفحة" title="استمع إلى الصفحة">${ICON.play}</button>`:""}<span class="pnum">${an(p)}</span><button class="ribbon" type="button" id="pstop" aria-label="توقفت هنا" title="توقفت هنا">${ICON.stop}</button></div>
        <button class="parrow" type="button" data-page="${p+1}" aria-label="الصفحة التالية" ${p>=604?"disabled":""}>${ICON.next}</button>
      </footer>
    </div></article>
  </div>`;
  swipeDir=0;window.scrollTo(0,0);fitPage();updatePageStop();markPlaying();
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>{if(curPage===p)fitPage()});
  $("#pstop").onclick=()=>{
    document.querySelectorAll(".verse.stopped").forEach(x=>x.classList.remove("stopped"));
    if(stopAt&&stopAt[0]===0&&stopAt[1]===p){stopAt=null;save("stop",null);toast("تم حذف موضع التوقف")}
    else{stopAt=[0,p];save("stop",stopAt);toast(`حُفظ موضع توقفك: الصفحة ${an(p)}`)}
    updatePageStop()};
  const pp=$("#pplay");if(pp){const onThis=()=>player.s&&pageOf(player.s,player.v)===p;
    const icon=()=>{pp.innerHTML=onThis()&&!audioPaused()?ICON.pause:ICON.play;pp.classList.toggle("here",!!onThis())};icon();
    pp.onclick=()=>{if(onThis()){togglePause()}else{const [s,v]=sv(PG[p]);playFrom(s,v)}setTimeout(icon,60)}}
  const body=$("#pbody");bindLongPress(body);
  body.addEventListener("keydown",e=>{if((e.key==="Enter"||e.key===" ")&&e.target.classList.contains("pv")){e.preventDefault();const [s,v]=e.target.dataset.sv.split(":").map(Number);openSheet(s,v)}});
  const mp=$("#mpage");let x0=null,y0=0,t0=0;
  mp.addEventListener("touchstart",e=>{if(e.touches.length!==1){x0=null;return}x0=e.touches[0].clientX;y0=e.touches[0].clientY;t0=Date.now()},{passive:true});
  mp.addEventListener("touchend",e=>{if(x0===null)return;const t=e.changedTouches[0],dx=t.clientX-x0,dy=t.clientY-y0;x0=null;
    if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5&&Date.now()-t0<800)turnPage(dx>0?1:-1)},{passive:true});
  if(pendingFlash){const el=document.querySelector(`.pv[data-sv="${pendingFlash[0]}:${pendingFlash[1]}"]`);pendingFlash=null;
    if(el){el.classList.add("flash");setTimeout(()=>el.classList.remove("flash"),1800)}}
  try{if(!localStorage.getItem("mt_hint_lp")){localStorage.setItem("mt_hint_lp","1");setTimeout(()=>{if(curPage)toast("اضغط مطولًا على أي آية لعرض الخيارات")},700)}}catch(e){}
}
/* Size the page to the screen like a printed page, then fit the text to fill it */
function fitPage(){
  const mp=$("#mpage"),body=$("#pbody");if(!mp||!body)return;
  const vh=(window.visualViewport&&window.visualViewport.height)||window.innerHeight;
  const top=Math.max(0,$(".bar").getBoundingClientRect().bottom);
  const plEl=$("#player");
  const hasPl=plEl&&!plEl.hidden&&plEl.offsetHeight>0;
  let bottomEdge=vh;
  if(hasPl){
    const plTop=plEl.getBoundingClientRect().top;
    bottomEdge=plTop>top+120?plTop:(vh-plEl.offsetHeight);
  }else{
    const safeB=parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sab"))||0;
    bottomEdge=vh-safeB;
  }
  const h=Math.max(360,Math.floor(bottomEdge-top-10));
  mp.style.height=h+"px";
  mp.style.maxWidth=(window.innerWidth<=520)?"100%":Math.round(Math.max(340,h*0.74))+"px";
  if(body.classList.contains("isqpc")){fitQPC();return}
  let lo=12,hi=34;
  for(let i=0;i<10;i++){const mid=(lo+hi)/2;body.style.fontSize=mid+"px";if(body.scrollHeight<=body.clientHeight+1)lo=mid;else hi=mid}
  body.style.fontSize=lo.toFixed(2)+"px";
}
let fitT=null;const onFitResize=()=>{clearTimeout(fitT);fitT=setTimeout(()=>{if(curPage)fitPage()},120)};
addEventListener("resize",onFitResize);
if(window.visualViewport)window.visualViewport.addEventListener("resize",onFitResize);
/* Long press on a verse opens its actions */
function bindLongPress(root){
  let timer=null,x=0,y=0,el=null;
  const cancel=()=>{clearTimeout(timer);timer=null;if(el){el.classList.remove("pressing");root.querySelectorAll(".qw.pressing").forEach(z=>z.classList.remove("pressing"))}el=null};
  root.addEventListener("pointerdown",e=>{const t=e.target.closest(".pv");if(!t||(e.pointerType==="mouse"&&e.button!==0))return;cancel();
    el=t;x=e.clientX;y=e.clientY;t.classList.add("pressing");if(t.classList.contains("qw"))root.querySelectorAll(`.qw[data-sv="${t.dataset.sv}"]`).forEach(z=>z.classList.add("pressing"));
    timer=setTimeout(()=>{const t2=el;cancel();if(!t2)return;try{navigator.vibrate&&navigator.vibrate(12)}catch(_){}
      const [s,v]=t2.dataset.sv.split(":").map(Number);openSheet(s,v)},480)});
  let bx=null;root.addEventListener("pointerdown",e=>{bx=e.target.closest("[data-bas]")?[e.clientX,e.clientY,Date.now()]:null});
  root.addEventListener("pointerup",e=>{const bm=e.target.closest("[data-bas]");if(bm&&bx&&Math.abs(e.clientX-bx[0])<10&&Math.abs(e.clientY-bx[1])<10&&Date.now()-bx[2]<600)basTap(+bm.dataset.bas);bx=null});
  root.addEventListener("pointermove",e=>{if(timer&&(Math.abs(e.clientX-x)>10||Math.abs(e.clientY-y)>10))cancel()});
  ["pointerup","pointercancel","pointerleave"].forEach(t=>root.addEventListener(t,cancel));
  root.addEventListener("contextmenu",e=>{if(e.target.closest(".pv"))e.preventDefault()});
  root.addEventListener("touchstart",e=>{if(e.touches.length===1)e.preventDefault()},{passive:false});
  root.addEventListener("selectstart",e=>e.preventDefault());
}
function updatePageStop(){const b=$("#pstop");if(!b)return;const on=!!stopAt&&stopAt[0]===0&&stopAt[1]===curPage;b.classList.toggle("here",on);b.setAttribute("aria-pressed",String(on));b.title=on?"موضع توقفك (المس للحذف)":"توقفت هنا"}
function turnPage(d){const np=curPage+d;if(np<1||np>604)return;swipeDir=d;closeSheet();pageSound();location.replace("#p"+np)}
document.addEventListener("keydown",e=>{if(!curPage||!$("#panel").hidden||!$("#sheet").hidden)return;if(e.target.matches("input"))return;
  if(e.key==="ArrowLeft")turnPage(1);else if(e.key==="ArrowRight")turnPage(-1)});

let sheetAt=null;
function closeSheet(){const sh=$("#sheet");if(!sh||sh.hidden)return;sh.hidden=true;$("#scrim").hidden=true;sheetAt=null;document.querySelectorAll(".pv.sel").forEach(x=>x.classList.remove("sel"))}
async function openSheet(s,v){
  document.querySelectorAll(".pv.sel").forEach(x=>x.classList.remove("sel"));
  const el=document.querySelector(`.pv[data-sv="${s}:${v}"]`);if(el)el.classList.add("sel");
  sheetAt=[s,v];const data=await loadSurah(s);const sh=$("#sheet");const mk=isMarked(s,v);
  sh.innerHTML=`<div class="wrap"><div class="sgrip"></div>
    <div class="shd"><span class="ref">سورة ${META[s-1][1]}، الآية ${an(v)}</span><button class="ib" type="button" id="sclose" aria-label="إغلاق">${ICON.close}</button></div>
    <p class="sverse">${esc(data.v[v-1])} <span class="ayn">﴿${an(v)}﴾</span></p>
    <div class="vbar">
      <button class="vb" type="button" data-act="tafsir" aria-expanded="false">${ICON.tafsir}تفسير</button>
      <button class="vb${mk?" saved":""}" type="button" data-act="mark" aria-pressed="${mk}">${ICON.mark}<span>${mk?"محفوظة":"علامة"}</span></button>
      ${STANDALONE?`<button class="vb" type="button" data-act="play" aria-pressed="false">${ICON.play}<span>استماع</span></button>`:`<a class="vb" href="https://quran.com/${s}/${v}" target="_blank" rel="noopener">${ICON.play}استماع</a>`}
      <button class="vb${isStop(s,v)?" here":""}" type="button" data-act="stop" aria-pressed="${isStop(s,v)}">${ICON.stop}<span>توقفت هنا</span></button>
      <button class="vb" type="button" data-act="copy">${ICON.copy}نسخ</button>
    </div>
    <div id="stafsir"></div></div>`;
  sheetOpenedAt=Date.now();sh.hidden=false;$("#scrim").hidden=false;markPlaying();
  $("#sclose").onclick=closeSheet;
  sh.querySelector(".vbar").onclick=e=>{const b=e.target.closest("[data-act]");if(!b)return;const act=b.dataset.act;
    if(act==="mark"){toggleMark(s,v);const on=isMarked(s,v);b.classList.toggle("saved",on);b.setAttribute("aria-pressed",on);b.querySelector("span").textContent=on?"محفوظة":"علامة"}
    if(act==="play"){if(player.s===s&&player.v===v)stopAudio();else playFrom(s,v)}
    if(act==="stop"){document.querySelectorAll(".pv.stopped").forEach(x=>x.classList.remove("stopped"));const allW=()=>document.querySelectorAll(`.pv[data-sv="${s}:${v}"]`).forEach(x=>x.classList.add("stopped"));
      if(isStop(s,v)){stopAt=null;save("stop",null);toast("تم حذف موضع التوقف")}
      else{stopAt=[s,v];save("stop",stopAt);allW();toast(`حُفظ موضع توقفك: ${META[s-1][1]} ${an(v)}`)}
      const on=isStop(s,v);b.classList.toggle("here",on);b.setAttribute("aria-pressed",String(on));updatePageStop()}
    if(act==="copy"){const txt=`${data.v[v-1]} ﴿${an(v)}﴾ [${META[s-1][1]}: ${an(v)}]`;const lbl=b.lastChild;
      try{navigator.clipboard.writeText(txt).then(()=>{lbl.textContent="نُسخت";setTimeout(()=>lbl.textContent="نسخ",1400)},()=>{})}catch(err){}}
    if(act==="tafsir"){const host=$("#stafsir");if(host.firstChild){host.innerHTML="";b.setAttribute("aria-expanded","false");return}
      b.setAttribute("aria-expanded","true");mountTafsir(host,s,v-1)}};
}
let sheetOpenedAt=0;
$("#pscrim").onclick=()=>closePicker();
document.addEventListener("keydown",e=>{if(e.key==="Escape")closePicker()});
$("#scrim").onclick=()=>{if(Date.now()-sheetOpenedAt>500)closeSheet()};
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeSheet()});

/* ---------- Search ---------- */
function norm(s){return s.replace(/[ؐ-ًؚ-ٰٟۖ-ۭ࣓-ࣿـ]/g,"")
  .replace(/[إأآٱ]/g,"ا").replace(/ى/g,"ي").replace(/ة/g,"ه").replace(/ؤ/g,"و").replace(/ئ/g,"ي").replace(/\s+/g," ").trim()}
let QURAN=null,QN=null;
const DIAC=/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF\u0640]/;
function highlight(orig,nq){
  let n="",map=[];
  for(let i=0;i<orig.length;i++){const c=orig[i];if(DIAC.test(c))continue;n+=norm(c)||c;map.push(i)}
  const at=n.indexOf(nq);if(at<0)return esc(orig);
  const st=map[at];let en=map[at+nq.length-1]+1;while(en<orig.length&&DIAC.test(orig[en]))en++;
  return esc(orig.slice(0,st))+"<mark>"+esc(orig.slice(st,en))+"</mark>"+esc(orig.slice(en));
}
async function ensureIndex(){if(QURAN)return;const r=await fetch("quran.json");QURAN=await r.json();QN=QURAN.map(s=>s.map(norm))}
const toLatin=s=>s.replace(/[٠-٩]/g,d=>AR.indexOf(d));
async function runSearch(q){
  const res=$("#res"),hint=$("#hint");q=q.trim();
  if(!q){res.innerHTML="";hint.textContent="اكتب كلمة دون تشكيل، مثل: الصبر، أو رقم السورة والآية مثل 2:255.";return}
  const ref=toLatin(q).match(/^(\d{1,3})\s*[:：.\/\-]\s*(\d{1,3})$/);
  if(ref){const s=+ref[1],v=+ref[2];if(s>=1&&s<=114&&v>=1&&v<=META[s-1][4]){hint.textContent="انتقال مباشر:";
      res.innerHTML=`<li><button type="button" data-go="${s}-${v}"><div class="ref">سورة ${META[s-1][1]}، الآية ${an(v)}</div><div class="t">اضغط للانتقال إلى الآية</div></button></li>`}
    else{res.innerHTML="";hint.textContent=`هذا الرقم غير موجود. السور من ${an(1)} إلى ${an(114)}.`}return}
  if(norm(q).length<2){res.innerHTML="";hint.textContent="اكتب حرفين على الأقل.";return}
  hint.textContent="جارٍ البحث…";
  try{await ensureIndex()}catch(e){hint.textContent="تعذّر تحميل فهرس البحث.";return}
  const nq=norm(q),out=[];let total=0;
  for(let s=0;s<114;s++)for(let v=0;v<QN[s].length;v++)if(QN[s][v].includes(nq)){total++;if(out.length<60)out.push([s+1,v+1])}
  hint.textContent=total?`${an(total)} نتيجة${total>60?` (تُعرض أول ${an(60)})`:""}`:"لا توجد نتائج. جرّب كلمة أقصر أو بدون "+"ال"+".";
  res.innerHTML=out.map(([s,v])=>`<li><button type="button" data-go="${s}-${v}"><div class="ref">${META[s-1][1]}، ${an(v)}</div><div class="t">${highlight(QURAN[s-1][v-1],nq)}</div></button></li>`).join("");
}
let st=null;$("#q").addEventListener("input",e=>{clearTimeout(st);st=setTimeout(()=>runSearch(e.target.value),250)});
$("#btnSearch").onclick=()=>{$("#panel").hidden=false;$("#q").focus();ensureIndex().catch(()=>{})};
$("#closeSearch").onclick=()=>{$("#panel").hidden=true};
document.addEventListener("keydown",e=>{if(e.key==="Escape")$("#panel").hidden=true});

/* ---------- Small helpers ---------- */
const ymd=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const today=()=>ymd(new Date());
function addDays(n){const d=new Date();d.setDate(d.getDate()+n);return ymd(d)}
const anD=x=>DIGW?String(x):an(x).replace(".","٫");
const fmtN=n=>an(String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g,DIGW?",":"٬"));
function fmtDur(sec){const m=Math.floor(sec/60);if(m<1)return sec>0?"أقل من دقيقة":`${an(0)} د`;const h=Math.floor(m/60),r=m%60;return h?`${an(h)} س${r?" "+an(r)+" د":""}`:`${an(m)} د`}
const LETTER=/[ء-غف-يٱ-ۓ]/g;
const letters=t=>(t.match(LETTER)||[]).length;
function verseText(s,v){const d=cache[s];return d&&d.v[v-1]||""}

/* ---------- Page-turn sound (synthesised paper) ---------- */
let actx=null;
function pageSound(){
  if(!store.get("pagesound",true)||(player.s&&!audioPaused()))return;
  try{
    actx=actx||new (window.AudioContext||window.webkitAudioContext)();if(actx.state==="suspended")actx.resume();
    const sr=actx.sampleRate,dur=.38,n=Math.floor(sr*dur),buf=actx.createBuffer(1,n,sr),d=buf.getChannelData(0);
    let lp=0;for(let i=0;i<n;i++){const t=i/n;const env=Math.pow(Math.sin(Math.PI*t),1.4)*(t<.35?1:.75);const crk=Math.random()<.015?2.4:1;
      lp=lp*.4+(Math.random()*2-1)*.6;d[i]=lp*env*crk}
    const now=actx.currentTime,src=actx.createBufferSource();src.buffer=buf;
    const bp=actx.createBiquadFilter();bp.type="bandpass";bp.Q.value=.8;bp.frequency.setValueAtTime(900,now);bp.frequency.exponentialRampToValueAtTime(3600,now+dur*.75);
    const hp=actx.createBiquadFilter();hp.type="highpass";hp.frequency.value=450;
    const g=actx.createGain();g.gain.setValueAtTime(.0001,now);g.gain.exponentialRampToValueAtTime(.32,now+.04);g.gain.exponentialRampToValueAtTime(.0001,now+dur);
    src.connect(bp);bp.connect(hp);hp.connect(g);g.connect(actx.destination);src.start(now);src.stop(now+dur+.02);
    clearTimeout(pageSound.t);pageSound.t=setTimeout(()=>{try{actx.close()}catch(e){}actx=null},1500);
  }catch(e){}
}

/* ---------- Statistics: automatic reading count, listening, time ---------- */
let ST=(()=>{const s=store.get("stats",null)||{};s.days=s.days||{};s.seen=s.seen||"";s.td=s.td&&s.td.d?s.td:{d:"",ids:[],lids:[]};s.td.lids=s.td.lids||[];return s})();
function decodeSeen(b){const u=new Uint8Array(780);try{const s=atob(b||"");for(let i=0;i<s.length&&i<780;i++)u[i]=s.charCodeAt(i)}catch(e){}return u}
let SEEN=decodeSeen(ST.seen);
const seenCount=()=>{let c=0;for(const x of SEEN){let y=x;while(y){c+=y&1;y>>=1}}return c};
let tdRead=new Set(ST.td.ids),tdListen=new Set(ST.td.lids),stDirty=false,lastStatPush=0;
function dayRec(){const d=today();if(ST.td.d!==d){ST.td={d,ids:[],lids:[]};tdRead=new Set();tdListen=new Set()}
  return ST.days[d]||(ST.days[d]={r:0,l:0,h:0,sec:0})}
function recordRead(s,v){const id=aid(s,v);const day=dayRec();if(tdRead.has(id))return;
  tdRead.add(id);ST.td.ids.push(id);day.r++;day.h+=letters(verseText(s,v))*10;SEEN[(id-1)>>3]|=1<<((id-1)&7);stDirty=true}
function recordListen(s,v){const id=aid(s,v);const day=dayRec();if(tdListen.has(id))return;tdListen.add(id);ST.td.lids.push(id);day.l++;stDirty=true}
function flushStats(force){if(!stDirty&&!force)return;stDirty=false;
  const keys=Object.keys(ST.days).sort();while(keys.length>400)delete ST.days[keys.shift()];
  try{ST.seen=btoa(String.fromCharCode.apply(null,SEEN))}catch(e){}
  store.set("stats",ST);
  if(cloud.doc&&Date.now()-lastStatPush>60000){lastStatPush=Date.now();store.set("t",Date.now());push()}}
let lastAct=Date.now();
/* 5 quick taps on the logo open the visitors page (the installed app has no address bar to type #admin) */
{let taps=0,tt=0;document.addEventListener("click",e=>{if(!e.target.closest("#home"))return;taps++;clearTimeout(tt);tt=setTimeout(()=>{taps=0},1500);if(taps>=5){taps=0;setTimeout(()=>{location.hash="#admin"},50)}},true)}
["pointerdown","keydown","scroll","touchstart","wheel"].forEach(t=>addEventListener(t,()=>{lastAct=Date.now()},{passive:true}));
const dwell=new Map();
function readTick(){
  let els;if(curPage)els=document.querySelectorAll("#pbody .pv");else if(current&&$("#verses"))els=document.querySelectorAll("#verses .verse");else return;
  const top=$(".bar").getBoundingClientRect().bottom,bottom=innerHeight-($("#player").hidden?0:$("#player").offsetHeight),vh=bottom-top;
  for(const el of els){
    let s,v;if(curPage){[s,v]=el.dataset.sv.split(":").map(Number)}else{s=current;v=+el.dataset.v}
    const id=aid(s,v);if(tdRead.has(id))continue;
    const r=el.getBoundingClientRect();const vis=Math.min(r.bottom,bottom)-Math.max(r.top,top);
    if(vis<=0||vis<Math.min(r.height*.5,vh*.5))continue;
    const need=Math.max(1.5,letters(verseText(s,v))/15);const t=(dwell.get(id)||0)+1;dwell.set(id,t);
    if(t>=need){recordRead(s,v);dwell.delete(id)}
    break;
  }
}
setInterval(()=>{
  if(document.visibilityState!=="visible")return;
  const playing=!!(player.s&&!audioPaused());
  if(!playing&&Date.now()-lastAct>180000)return;
  dayRec().sec++;stDirty=true;readTick();
},1000);
setInterval(()=>flushStats(),10000);
addEventListener("pagehide",()=>flushStats());
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")flushStats()});

function lastDays(n){const out=[];for(let i=n-1;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);out.push({k:ymd(d),day:d.getDate()})}return out}
function streak(){let c=0;const d=new Date();const ok=k=>{const x=ST.days[k];return x&&(x.r>0||x.sec>=120)};
  if(!ok(ymd(d)))d.setDate(d.getDate()-1);while(ok(ymd(d))){c++;d.setDate(d.getDate()-1)}return c}
/* ---------- Memorization (hifz) ---------- */
let HZ=store.get("hifz",null)||{};
const BOX=[1,3,7,14,30,60];
function hzSave(){save("hifz",HZ)}
function setHzStatus(s,st){if(st===1)return setCurrent(s);if(!st){delete HZ[s]}else{HZ[s]={st:2,box:0,due:addDays(BOX[0])}}hzSave();return 0}
function hzReview(s,ok){const h=HZ[s];if(!h)return;const box=ok?Math.min(BOX.length-1,(h.box||0)+1):0;HZ[s]={st:2,box,due:addDays(BOX[box])};hzSave()}
const hzDue=()=>Object.keys(HZ).map(Number).filter(s=>HZ[s].st===2&&HZ[s].due<=today()).sort((a,b)=>a-b);
function daysUntil(k){return Math.round((new Date(k+"T00:00:00")-new Date(today()+"T00:00:00"))/864e5)}
function hzPill(s){const h=HZ[s];if(!h)return "";if(h.st===2)return h.due<=today()?'<span class="pill due">للمراجعة</span>':'<span class="pill mem">محفوظة</span>';return '<span class="pill learn">قيد الحفظ</span>'}
const STARP='<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 2l5.3 5.9 7.4.8.8 7.4L39.4 20l-5.9 5.3-.8 7.4-7.4.8L20 39.4l-5.3-5.9-7.4-.8-.8-7.4L.6 20l5.9-5.3.8-7.4 7.4-.8z"/></svg>';
function hzRow(s){const m=META[s-1];return `<li><a class="hzrow" href="#hifz-${s}"><span class="num">${STARP}<b>${an(s)}</b></span><span class="meta"><span class="sname">سورة ${m[1]}</span><br><span class="smeta">${an(m[4])} آية</span></span>${hzPill(s)}</a></li>`}
/* ---------- Memorization of one surah, in three steps: listen (loop) → recite (the app checks) → review ---------- */
let hzS=0;
const isMark=w=>!/[ء-يٱ-ۓ]/.test(w);
const hzCnt=()=>{const c=store.get("hzcnt",3)|0;return [1,3,5,7,10].includes(c)?c:3};
const hzReps=()=>{const r=store.get("hzreps2",3);return [3,5,7,10].includes(r)?r:3};
const hzLearned=(n,N)=>{const h=HZ[n];if(!h)return Math.max(0,Math.min(N,store.get("hzat"+n,1)-1));if(h.st===2)return N;return Math.max(0,Math.min(N,(h.at||1)-1))};
/* the verses being learned: from the saved position (or the group the reader moved to), «count» verses */
function hzGroup(n,N){const g=store.get("hzg"+n,0),a=Math.max(1,Math.min(N,g||hzLearned(n,N)+1));return [a,Math.min(N,a+hzCnt()-1)]}
const hzVerses=(n,data,a,b,cls)=>{let h="";for(let v=a;v<=b;v++)h+=`<p class="hzv${cls?" "+cls:""}" data-sv="${n}:${v}">${esc(data.v[v-1])} <span class="ayn">﴿${an(v)}﴾</span></p>`;return h};
const follow=(s,v)=>{const el=document.querySelector(`.hzv[data-sv="${s}:${v}"]`);if(el){const q=el.getBoundingClientRect();if(q.top<90||q.bottom>innerHeight-150)el.scrollIntoView({block:"center",behavior:"smooth"})}};
function repChips(id,val,opts){return `<div class="chips" id="${id}">${opts.map(r=>`<button type="button" data-r="${r}" aria-pressed="${val===r}">${an(r)}×</button>`).join("")}</div>`}
const noAudio=`<div class="card"><p class="note2">الاستماع يعمل في نسخة التطبيق على mushaf-tadabbur.vercel.app.</p></div>`;

/* step 1 — listen to the group in a loop */
function drawListen(n,data){
  const N=data.v.length,[a,b]=hzGroup(n,N),reps=hzReps(),body=$("#hzBody");
  body.innerHTML=`${hzGroupCard(n,N,a,b)}
    ${STANDALONE?`<section class="card hzact">
      <div class="hzrow2"><span class="lbl">عدد مرات الاستماع</span>${repChips("hzReps",reps,[3,5,7,10])}</div>
      <button class="btn gold big" type="button" id="hzPlay">${ICON.play}<span>استمع ${an(reps)} مرات</span></button>
      <div class="counter" id="hzCount" aria-live="polite"></div>
    </section>`:noAudio}
    <div id="hzAfter"></div><h3 class="rvh">سورة ${META[n-1][1]}</h3><div class="hztext pick" id="hzAll">${hzVerses(n,data,1,N)}</div>`;
  bindGroup(n,data,drawListen);
  /* the chosen verses stand out in the full text; tapping a verse starts the group there */
  const all=$("#hzAll");all.querySelectorAll(".hzv").forEach(p=>{const v=+p.dataset.sv.split(":")[1];p.classList.toggle("ingrp",v>=a&&v<=b);p.classList.toggle("first",v===a);p.classList.toggle("lastg",v===b)});
  /* «change the start»: every verse becomes clear, tap the first one, the focus comes back */
  const pickOn=on=>{all.classList.toggle("choosing",on);document.body.classList.toggle("hzpicking",on);
    if(on){const f=all.querySelector(".hzv.first");if(f)f.scrollIntoView({block:"center",behavior:"smooth"});toast("اضغط على الآية التي تبدأ منها")}};
  $("#hzPick").onclick=()=>pickOn(!all.classList.contains("choosing"));
  all.onclick=e=>{const p=e.target.closest(".hzv");if(!p)return;if(!all.classList.contains("choosing")){pickOn(true);return}
    const v=+p.dataset.sv.split(":")[1];store.set("hzg"+n,v);document.body.classList.remove("hzpicking");if(player.queue)stopAudio();drawListen(n,data);
    const el=document.querySelector(`#hzAll .hzv[data-sv="${n}:${v}"]`);if(el)el.scrollIntoView({block:"center"});toast(`تبدأ من الآية ${an(v)}`)};if(!STANDALONE)return;
  $("#hzReps").onclick=e=>{const x=e.target.closest("[data-r]");if(x){store.set("hzreps2",+x.dataset.r);if(player.queue)stopAudio();drawListen(n,data)}};
  const btn=$("#hzPlay"),label=t=>{btn.querySelector("span").textContent=t};
  btn.onclick=()=>{
    const items=[];for(let r=1;r<=reps;r++)for(let v=a;v<=b;v++)items.push([n,v,r]);
    $("#hzAfter").innerHTML="";
    playQueue(items,(s,v,r)=>{const c=$("#hzCount");if(c)c.innerHTML=`المرة <b>${an(r)}</b> من ${an(reps)} · الآية ${an(v)}`;follow(s,v)},
      ()=>{if(!$("#hzPlay"))return;label("استمع مرة أخرى");$("#hzCount").textContent="";
        $("#hzAfter").innerHTML=`<section class="card nextstep"><b>انتهى الاستماع</b><p>هل أنت جاهز لتسميع الآيات من حفظك؟</p><button class="btn gold" type="button" id="toRecite">انتقل إلى التسميع ←</button></section>`;
        $("#toRecite").onclick=()=>hzSwitch("recite");$("#hzAfter").scrollIntoView({block:"center",behavior:"smooth"})});
    label(`أعد من البداية`);
  };
}
/* the group card shared by listen and recite: which verses, how many, previous / next group */
function hzGroupCard(n,N,a,b){const L=hzLearned(n,N),cnt=hzCnt();
  return `<section class="card hzgroup">
    <div class="hzg-main"><span class="lbl">الآيات</span><b>${a===b?an(a):`${an(a)} – ${an(b)}`}</b><span class="muted">من ${an(N)}</span></div>
    <div class="hzg-ctl">
      <div class="chips cntchips" role="group" aria-label="عدد الآيات">${[1,3,5,7,10].map(c=>`<button type="button" data-n="${c}" aria-pressed="${cnt===c}">${an(c)}</button>`).join("")}</div>
    </div>
    <button class="btn pickbtn" type="button" id="hzPick"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg><span>تغيير البداية</span></button>
    ${HZ[n]&&HZ[n].st===1?`<div class="hzprog"><i style="width:${Math.round(L/N*100)}%"></i></div><small class="muted">حفظتَ ${an(L)} من ${an(N)} آية</small>`:""}
  </section>`}
function bindGroup(n,data,redraw){const N=data.v.length,c=$(".hzgroup");if(!c)return;
  c.onclick=e=>{const x=e.target.closest("button");if(!x||x.disabled||!(x.dataset.n||x.dataset.g))return;const [a,b]=hzGroup(n,N),cnt=hzCnt();
    if(x.dataset.n){store.set("hzcnt",+x.dataset.n)}
    else if(x.dataset.g==="next")store.set("hzg"+n,Math.min(N,b+1));
    else if(x.dataset.g==="prev")store.set("hzg"+n,Math.max(1,a-cnt));
    if(player.queue)stopAudio();stopRec();rec=null;redraw(n,data)}}

/* step 2 — recite the group from memory; passing saves the position and moves to the next verses */
function drawRecite(n,data){
  const N=data.v.length,[a,b]=hzGroup(n,N),body=$("#hzBody");
  body.innerHTML=`<div id="rcBox"></div>`;
  reciteView($("#rcBox"),n,data,a,b,{
    onPass:()=>{const h=HZ[n];let msg="";
      if(!h||h.st!==2){if(!h||h.st!==1){setCurrent(n)}
        const H=HZ[n];if(H&&H.st===1){
          if(b>=N){HZ[n]={st:2,box:0,due:addDays(BOX[0])};hzSave();store.set("hzg"+n,0);return {msg:`ما شاء الله، أتممت حفظ سورة ${META[n-1][1]}`,next:null}}
          H.at=Math.max(H.at||1,b+1);hzSave();msg=`حُفظ موضعك: الآية ${an(b+1)}`}}
      if(b>=N)return {msg:msg||"أتممت آخر السورة",next:null};
      store.set("hzg"+n,b+1);const nb=Math.min(N,b+hzCnt());
      return {msg,next:{label:`الآيات التالية (${an(b+1)}${nb>b+1?` – ${an(nb)}`:""}) ←`,go:()=>hzSwitch("listen")}}},
    onRetry:()=>hzSwitch("listen")});
}
/* the reciting box: hidden text, microphone, hint, result. Tolerant by default (strict in the settings). */
function reciteView(box,n,data,a,b,cb){
  stopRec();
  if(!STANDALONE){box.innerHTML=`<div class="card"><p class="note2">التسميع بالميكروفون يعمل في نسخة التطبيق على mushaf-tadabbur.vercel.app.</p></div>`;return}
  const show=false,strict=store.get("strict",false);
  const words=[];let html="";
  for(let v=a;v<=b;v++){const ws=data.v[v-1].split(" ");
    html+=`<p class="hzv" data-sv="${n}:${v}">`+ws.map(w=>{if(isMark(w))return esc(w);const k=words.length;words.push(skel(w));return `<span class="rw${show?" peek":""}" data-k="${k}">${esc(w)}</span>`}).join(" ")+` <span class="ayn">﴿${an(v)}﴾</span></p>`}
  box.innerHTML=`${SRC?"":`<p class="note2">المتصفح لا يدعم التعرّف على الصوت: اقرأ من حفظك ثم اكشف النص لتتحقق.</p>`}
    <div id="recText" class="rectext">${html}</div><div id="recRes"></div>
    <div class="recbar"><i class="lvl" id="recLvl" aria-hidden="true"></i><div class="recstat"><b id="recStat">${an(0)} / ${an(words.length)}</b><span class="heard" id="recHeard" aria-live="polite"></span></div>
      <button class="btn hint" type="button" id="recHint" title="أظهر الكلمة التالية">تلميح</button>
      <button class="btn gold mic" type="button" id="recBtn">${SRC?`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg><span>ابدأ</span>`:"<span>اكشف النص</span>"}</button></div>`;
  const spans=[...box.querySelectorAll(".rw")],vEls=[...box.querySelectorAll(".hzv")];
  const vStart={},vEnd={},vOf=[];spans.forEach((sp,k)=>{const v=+sp.closest(".hzv").dataset.sv.split(":")[1];vOf[k]=v;if(vStart[v]===undefined)vStart[v]=k;vEnd[v]=k});
  /* word state: 0 not yet, 1 recited, 2 missed, 3 shown by a hint */
  let startIdx=0,fixed=new Array(words.length).fill(0),last={st:fixed.slice(),pos:0},lastV=0,running=false,ended=false;
  const merged=al=>{const st=fixed.slice();for(let k=startIdx;k<st.length;k++)st[k]=al.st[k];return {st,pos:al.pos}};
  const score=al=>al.st.filter(x=>x===1).length*2+al.pos;
  const paint=(st,pos,done)=>{spans.forEach((s,k)=>{s.classList.toggle("ok",st[k]===1);s.classList.toggle("hinted",st[k]===3);s.classList.toggle("miss",st[k]===2||(done&&st[k]===0))});
    const curV=pos<spans.length?vOf[pos]:0;
    vEls.forEach(e=>{const v=+e.dataset.sv.split(":")[1];e.classList.toggle("cur",!done&&running&&v===curV)});
    const ok=st.filter(x=>x===1).length;$("#recStat").textContent=`${an(ok)} / ${an(words.length)}`;
    if(!done&&curV&&curV!==lastV){lastV=curV;const el=vEls.find(e=>+e.dataset.sv.split(":")[1]===curV);if(el){const q=el.getBoundingClientRect();if(q.top<90||q.bottom>innerHeight-170)el.scrollIntoView({block:"center",behavior:"smooth"})}}};
  const btnLabel=t=>{const s=$("#recBtn span");if(s)s.textContent=t};
  const setLive=on=>{running=on;document.body.classList.toggle("reclive",on);$("#recBtn").classList.toggle("live",on)};
  const result=()=>{const st=last.st,T=words.length,ok=st.filter(x=>x===1).length,err=T-ok;
    const allowed=strict?0:Math.max(1,Math.round(T*.1));return {ok,err,T,pass:err<=allowed}};
  const finish=()=>{stopRec();rec=null;setLive(false);ended=true;paint(last.st,last.pos,true);btnLabel("أعد");$("#recHeard").textContent="";
    const r=result(),res=$("#recRes");
    if(r.pass){const out=cb.onPass?cb.onPass():{};
      res.innerHTML=`<section class="card result ok"><b>${r.err?"أحسنت":"ما شاء الله، تسميع متقن"}</b><p>${an(r.ok)} من ${an(r.T)} كلمة صحيحة${r.err?` (${an(r.err)} ${r.err===1?"خطأ صغير":"أخطاء صغيرة"})`:""}.${out&&out.msg?`<br>${out.msg}`:""}</p>${out&&out.next?`<button class="btn gold" type="button" id="resNext">${out.next.label}</button>`:""}</section>`;
      if(out&&out.next)$("#resNext").onclick=out.next.go;toast(r.err?"أحسنت":"ما شاء الله")}
    else{if(cb.onFail)cb.onFail();
      res.innerHTML=`<section class="card result ko"><b>تحتاج إلى مراجعة</b><p>${an(r.err)} ${r.err===1?"كلمة":"كلمات"} لم تُقرأ صحيحة (بالأحمر). استمع إليها مرة أخرى ثم أعد التسميع.</p><div class="btns">${cb.onRetry?'<button class="btn gold" type="button" id="resListen">أعد الاستماع</button>':""}<button class="btn" type="button" id="resAgain">أعد المحاولة</button></div></section>`;
      if(cb.onRetry)$("#resListen").onclick=cb.onRetry;$("#resAgain").onclick=()=>reciteView(box,n,data,a,b,cb)}
    res.scrollIntoView({block:"center",behavior:"smooth"})};
  /* tap a verse to continue from it */
  $("#recText").onclick=e=>{const p=e.target.closest(".hzv");if(!p||!running)return;const v=+p.dataset.sv.split(":")[1];if(vStart[v]===undefined)return;
    startIdx=vStart[v];fixed=last.st.slice();for(let k=startIdx;k<fixed.length;k++)fixed[k]=0;lastV=0;last={st:fixed.slice(),pos:startIdx};paint(last.st,startIdx,false);
    if(rec){try{rec.r.abort()}catch(x){}}toast(`أتابع معك من الآية ${an(v)}`)};
  /* hint: show the next word (it counts as a small mistake) */
  $("#recHint").onclick=()=>{if(ended)return;const k=last.pos;if(k>=words.length)return;fixed=last.st.slice();fixed[k]=3;startIdx=k+1;last={st:fixed.slice(),pos:startIdx};paint(last.st,last.pos,false);
    if(startIdx>=words.length&&!SRC)finish()};
  const toWords=t=>t.split(/\s+/).filter(Boolean).map(skel).filter(Boolean);
  const commit=(ws,final)=>{const al=alignRec(ws,words,startIdx,final);for(let k=startIdx;k<al.pos;k++)fixed[k]=al.st[k];startIdx=al.pos;return final?ws.length:al.used};
  $("#recBtn").onclick=()=>{
    if(!SRC){if(ended){reciteView(box,n,data,a,b,cb);return}
      spans.forEach(s=>s.classList.add("peek"));box.querySelector(".recbar").outerHTML=`<div class="btns selfcheck"><button class="btn gold" type="button" id="scOk">قرأتها صحيحة</button><button class="btn" type="button" id="scKo">أخطأت</button></div>`;
      $("#scOk").onclick=()=>{last={st:new Array(words.length).fill(1),pos:words.length};ended=true;const out=cb.onPass?cb.onPass():{};$("#recRes").innerHTML=`<section class="card result ok"><b>أحسنت</b><p>${out&&out.msg||""}</p>${out&&out.next?`<button class="btn gold" type="button" id="resNext">${out.next.label}</button>`:""}</section>`;if(out&&out.next)$("#resNext").onclick=out.next.go};
      $("#scKo").onclick=()=>{if(cb.onFail)cb.onFail();if(cb.onRetry)cb.onRetry();else reciteView(box,n,data,a,b,cb)};return}
    if(rec){finish();return}
    if(player.s)stopAudio();
    if(ended){reciteView(box,n,data,a,b,cb);setTimeout(()=>{const nb=$("#recBtn");if(nb)nb.click()},50);return}
    lastV=0;last={st:fixed.slice(),pos:startIdx};setLive(true);paint(last.st,startIdx,false);$("#recHeard").textContent="أستمع إليك…";$("#recRes").innerHTML="";
    const r=new SRC();r.lang="ar-SA";r.continuous=true;r.interimResults=true;r.maxAlternatives=3;
    rec={r,want:true};btnLabel("إنهاء");
    /* recognised words are locked in, so new speech is only compared with the rest of the passage */
    const used={};
    r.onresult=e=>{let pending=[],raw=[];
      for(let i=e.resultIndex;i<e.results.length;i++){const res=e.results[i],u=used[i]||0;
        let best=res[0].transcript,bs=-1;for(let j=0;j<res.length;j++){const t=res[j].transcript;const sc=score(alignRec(toWords(t).slice(u),words,startIdx,res.isFinal));if(sc>bs){bs=sc;best=t}}
        const ws=toWords(best),rest=ws.slice(Math.min(u,ws.length));
        if(res.isFinal){commit(rest,true);used[i]=ws.length}
        else{const k=rest.length>1?commit(rest.slice(0,-1),false):0;used[i]=Math.min(u,ws.length)+k;pending.push(...rest.slice(k));raw.push(...best.split(/\s+/).filter(Boolean).slice(used[i]))}}
      last=merged(alignRec(pending,words,startIdx,false));paint(last.st,last.pos,false);
      $("#recHeard").textContent=raw.join(" ");
      if(last.pos>=words.length||startIdx>=words.length)setTimeout(()=>{if(rec)finish()},350)};
    r.onerror=e=>{if(e.error==="no-speech"||e.error==="aborted")return;rec&&(rec.want=false);
      toast(e.error==="not-allowed"||e.error==="service-not-allowed"?"اسمح للمتصفح باستعمال الميكروفون والتعرّف على الكلام، ثم أعد المحاولة":"تعذّر التعرّف على الصوت. تحقّق من الاتصال وأعد المحاولة");
      btnLabel("ابدأ");setLive(false);rec=null};
    r.onend=()=>{for(const k in used)delete used[k];if(rec&&rec.want){try{r.start()}catch(e){setTimeout(()=>{if(rec&&rec.want)try{r.start()}catch(x){}},250)}}};
    try{r.start()}catch(e){toast("تعذّر تشغيل الميكروفون");rec=null;setLive(false);btnLabel("ابدأ")}
  };
}

/* step 3 — review: the whole surah, up to my position, the last verses before it, or a chain to An-Nas */
let rvChain=null;
function drawReview(n,data){
  const N=data.v.length,L=hzLearned(n,N),body=$("#hzBody"),cur=HZ[n]&&HZ[n].st===1;
  let mode=store.get("rvmode","full");if((mode==="upto"||mode==="last")&&!(cur&&L>0))mode="full";
  const k=[3,5,10].includes(store.get("rvlast",3))?store.get("rvlast",3):3,reps=[1,3,5,7].includes(store.get("rvreps",1))?store.get("rvreps",1):1;
  const opt=(m,t,sub,dis)=>`<button type="button" class="rvopt" data-m="${m}" aria-pressed="${mode===m}" ${dis?"disabled":""}><i></i><span><b>${t}</b><small>${sub}</small></span></button>`;
  const lastA=Math.max(1,L-k+1);
  body.innerHTML=`<section class="card rvcard">
      <div class="rvopts">
        ${opt("full","السورة كاملة",`الآيات ${an(1)} – ${an(N)}`)}
        ${opt("upto","من البداية إلى موضعي",cur&&L>0?`الآيات ${an(1)} – ${an(L)}`:"حين تبدأ حفظ هذه السورة",!(cur&&L>0))}
        ${opt("last","آخر ما حفظت",cur&&L>0?`الآيات ${an(lastA)} – ${an(L)}`:"حين تبدأ حفظ هذه السورة",!(cur&&L>0))}
        ${opt("chain","تسلسل حتى سورة الناس",n>=114?"هذه آخر سورة":`${META[n-1][1]} ثم ${n+1<114?`${META[n][1]}، ${META[n+1][1]}… حتى الناس`:"الناس"}`)}
      </div>
      ${mode==="last"?`<div class="hzrow2"><span class="lbl">عدد الآيات</span><div class="chips" id="rvK">${[3,5,10].map(x=>`<button type="button" data-k="${x}" aria-pressed="${k===x}">${an(x)}</button>`).join("")}</div></div>`:""}
      ${STANDALONE&&mode!=="chain"?`<div class="hzrow2"><span class="lbl">التكرار</span>${repChips("rvReps",reps,[1,3,5,7])}</div>`:""}
      <div class="btns rvgo">${STANDALONE?`<button class="btn gold" type="button" id="rvListen">${ICON.play}<span>استمع</span></button>`:""}<button class="btn" type="button" id="rvRecite"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg><span>سمّع</span></button></div>
      <div class="counter" id="rvCount" aria-live="polite"></div>
    </section><div id="rvBox"></div>`;
  body.querySelector(".rvopts").onclick=e=>{const x=e.target.closest("[data-m]");if(!x||x.disabled)return;store.set("rvmode",x.dataset.m);rvChain=null;if(player.queue)stopAudio();stopRec();rec=null;drawReview(n,data)};
  const rk=$("#rvK");if(rk)rk.onclick=e=>{const x=e.target.closest("[data-k]");if(x){store.set("rvlast",+x.dataset.k);drawReview(n,data)}};
  const rr=$("#rvReps");if(rr)rr.onclick=e=>{const x=e.target.closest("[data-r]");if(x){store.set("rvreps",+x.dataset.r);if(player.queue)stopAudio();drawReview(n,data)}};
  const range=mode==="upto"?[1,L]:mode==="last"?[lastA,L]:[1,N];
  const box=$("#rvBox");
  const showText=(s,d,a,b)=>{box.innerHTML=`<h3 class="rvh">سورة ${META[s-1][1]}</h3><div class="hztext">${hzVerses(s,d,a,b)}</div>`};
  if(mode==="chain"){chainStart(n,data,N,L,cur);return}
  showText(n,data,range[0],range[1]);
  const lb=$("#rvListen");if(lb)lb.onclick=()=>{
    const items=[];for(let r=1;r<=reps;r++)for(let v=range[0];v<=range[1];v++)items.push([n,v,r]);
    playQueue(items,(s,v,r)=>{const c=$("#rvCount");if(c)c.innerHTML=`${reps>1?`المرة <b>${an(r)}</b> من ${an(reps)} · `:""}الآية ${an(v)}`;follow(s,v)},
      ()=>{const l=$("#rvListen");if(l)l.querySelector("span").textContent="استمع";const c=$("#rvCount");if(c)c.textContent="انتهت المراجعة، بارك الله فيك"})};
  $("#rvRecite").onclick=()=>{if(player.queue)stopAudio();reciteView(box,n,data,range[0],range[1],{
    onPass:()=>{if(HZ[n]&&HZ[n].st===2)hzReview(n,true);return {msg:HZ[n]&&HZ[n].st===2?"سُجّلت مراجعتك":""}},
    onFail:()=>{if(HZ[n]&&HZ[n].st===2)hzReview(n,false)},onRetry:null});box.scrollIntoView({block:"start",behavior:"smooth"})};
  /* chain: this surah (up to my position when I am learning it), then the following surahs one by one, pausing after each */
  function chainStart(){
    rvChain={i:0,list:[]};for(let s=n;s<=114;s++)rvChain.list.push(s);
    const lb=$("#rvListen");if(lb)lb.onclick=()=>chainPlay();
    $("#rvRecite").onclick=()=>chainRecite();
    chainShow();
  }
  async function chainData(){const s=rvChain.list[rvChain.i],d=s===n?data:await loadSurah(s),M=d.v.length;
    const b=s===n&&cur&&L>0?L:M;return {s,d,a:1,b}}
  async function chainShow(note){const c=await chainData();if(!rvChain)return;
    box.innerHTML=`<div class="chainhead"><span class="muted">${an(rvChain.i+1)} من ${an(rvChain.list.length)}</span><b>سورة ${META[c.s-1][1]}</b>${c.b<c.d.v.length?`<small class="muted">حتى الآية ${an(c.b)}</small>`:""}</div>
      ${note||""}<div class="hztext">${hzVerses(c.s,c.d,c.a,c.b)}</div>`}
  function chainChoices(c){const last=rvChain.i>=rvChain.list.length-1;
    return `<section class="card nextstep"><b>انتهت سورة ${META[c.s-1][1]}</b><div class="btns">
      <button class="btn" type="button" data-ch="again">أعد الاستماع</button><button class="btn" type="button" data-ch="recite">سمّعها</button>
      ${last?"":`<button class="btn gold" type="button" data-ch="next">${META[rvChain.list[rvChain.i+1]-1][1]} ←</button>`}</div></section>`}
  function bindChoices(c){box.querySelectorAll("[data-ch]").forEach(x=>x.onclick=()=>{const a=x.dataset.ch;
    if(a==="again")chainPlay();else if(a==="recite")chainRecite();else{rvChain.i++;chainPlay()}})}
  async function chainPlay(){
    const c=await chainData();if(!rvChain)return;await chainShow();
    const items=[];for(let v=c.a;v<=c.b;v++)items.push([c.s,v,1]);
    playQueue(items,(s,v)=>{const cc=$("#rvCount");if(cc)cc.innerHTML=`سورة ${META[s-1][1]} · الآية ${an(v)}`;follow(s,v)},
      ()=>{const l2=$("#rvListen");if(l2)l2.querySelector("span").textContent="استمع";const cc=$("#rvCount");if(cc)cc.textContent="";
        box.insertAdjacentHTML("beforeend",chainChoices(c));bindChoices(c);box.lastElementChild.scrollIntoView({block:"center",behavior:"smooth"})})}
  async function chainRecite(){if(player.queue)stopAudio();const c=await chainData();if(!rvChain)return;
    box.innerHTML=`<div class="chainhead"><span class="muted">${an(rvChain.i+1)} من ${an(rvChain.list.length)}</span><b>تسميع سورة ${META[c.s-1][1]}</b></div><div id="chRec"></div>`;
    reciteView($("#chRec"),c.s,c.d,c.a,c.b,{
      onPass:()=>{if(HZ[c.s]&&HZ[c.s].st===2)hzReview(c.s,true);const last=rvChain.i>=rvChain.list.length-1;
        return {msg:"",next:last?null:{label:`${META[rvChain.list[rvChain.i+1]-1][1]} ←`,go:()=>{rvChain.i++;chainPlay()}}}},
      onFail:()=>{if(HZ[c.s]&&HZ[c.s].st===2)hzReview(c.s,false)},
      onRetry:()=>chainPlay()})}
}
function hzSwitch(t){store.set("hztab3",t);if(player.queue)stopAudio();stopRec();rec=null;
  const tb=$("#hzTab");if(tb)tb.querySelectorAll("button").forEach(z=>z.setAttribute("aria-selected",String(z.dataset.t===t)));
  const d=cache[hzS];if(!d)return;({listen:drawListen,recite:drawRecite,review:drawReview}[t]||drawListen)(hzS,d);window.scrollTo({top:0,behavior:"smooth"})}
let rec=null;
function stopRec(){if(rec){rec.want=false;try{rec.r.stop()}catch(e){}}document.body.classList.remove("reclive")}

const SRC=window.SpeechRecognition||window.webkitSpeechRecognition;
const skel=w=>norm(w).replace(/[اء]/g,"");
function lev(a,b){if(a===b)return 0;const m=a.length,n=b.length;if(!m)return n;if(!n)return m;let p=Array.from({length:n+1},(_,j)=>j);
  for(let i=1;i<=m;i++){const c=[i];for(let j=1;j<=n;j++)c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));p=c}return p[n]}
const wordMatch=(a,b)=>a===b||(a.length>1&&b.length>1&&lev(a,b)<=Math.max(1,Math.floor(Math.max(a.length,b.length)*.45)));
/* "almost right": looser similarity, and very short words (لا / ما / من / إن) are easily confused by the recogniser */
/* strict match for two words heard as one, or one word heard as two */
const joinMatch=(a,b)=>a===b||(Math.min(a.length,b.length)>=Math.max(a.length,b.length)*.8&&lev(a,b)<=Math.floor(Math.max(a.length,b.length)*.2));
const nearMatch=(a,b)=>(a.length<=2&&b.length<=2)||lev(a,b)<=Math.ceil(Math.max(a.length,b.length)*.67);
function alignRec(spoken,target,start,final){const T=target.length,st=new Array(T).fill(0);let i=start||0,used=0;
  const mark=(from,to)=>{for(let j=from;j<to;j++)st[j]=target[j].length<=2?1:2}; /* short words (لا، ما، من…) are often dropped by the recogniser: not counted as errors */
  const endOk=q=>final&&q+1>=spoken.length; /* last word of a finished phrase: nothing more will confirm it */
  for(let q=0;q<spoken.length;q++){const w=spoken[q];if(i>=T)break;const i0=i;
    if(step())used=q+1;
    function step(){
    if(wordMatch(w,target[i])){st[i]=1;i++;return true}
    /* two words heard as one ("ماعبد" for «ما أعبد», "وليدين" for «ولي دين») */
    if(i+1<T&&joinMatch(w,target[i]+target[i+1])){st[i]=st[i+1]=1;i+=2;return true}
    if(i+2<T&&target[i].length<=2&&joinMatch(w,target[i+1]+target[i+2])){mark(i,i+1);st[i+1]=st[i+2]=1;i+=3;return true}
    /* one word heard as two */
    if(q+1<spoken.length&&joinMatch(w+spoken[q+1],target[i])){st[i]=1;i++;q++;return true}
    /* almost right, and the next spoken word confirms the position */
    if(nearMatch(w,target[i])&&(i+1>=T||endOk(q)||(q+1<spoken.length&&wordMatch(spoken[q+1],target[i+1])))){st[i]=1;i++;return true}
    /* a real skip: jump ahead only when the next spoken word confirms it (or it is the last word) */
    let hit=-1;
    for(let k=1;k<=2&&i+k<T;k++){if(!wordMatch(w,target[i+k]))continue;
      if(target[i+k].length>=3&&(i+k+1>=T||(endOk(q)&&target[i+k].length>=4)||(q+1<spoken.length&&wordMatch(spoken[q+1],target[i+k+1])))){hit=i+k;break}}
    if(hit<0)return false;mark(i,hit);st[hit]=1;i=hit+1;return true}
  }
  return {st,pos:i,used}}
/* ---------- Settings ---------- */
/* ---------- Statistics page (v4: today first, daily goal in pages) ---------- */
const LPP=538.7; /* average letters per mushaf page (325 386 letters / 604 pages) */
const goalPages=()=>store.get("goal",2);
const pagesOf=r=>r?(r.h||0)/10/LPP:0;
const fmtP=x=>anD((Math.round(x*10)/10).toString());
function ringSVG(frac,size,label,sub){const r=size/2-7,C=2*Math.PI*r;
  return `<svg class="ring" viewBox="0 0 ${size} ${size}" style="width:${size}px;height:${size}px" aria-hidden="true"><circle class="bg" cx="${size/2}" cy="${size/2}" r="${r}"/><circle class="fg" cx="${size/2}" cy="${size/2}" r="${r}" stroke-dasharray="${(C*Math.min(1,frac)).toFixed(1)} ${C.toFixed(1)}"/><text x="${size/2}" y="${size/2+(sub?1:5)}" text-anchor="middle" style="font-size:${size/5}px">${label}</text>${sub?`<text x="${size/2}" y="${size/2+size/6}" text-anchor="middle" class="rs">${sub}</text>`:""}</svg>`}
function chartSVG(metric,n){
  const ds=lastDays(n),goal=goalPages();
  const vals=ds.map(x=>{const r=ST.days[x.k];if(!r)return 0;return metric==="sec"?Math.round(r.sec/60):metric==="p"?Math.round(pagesOf(r)*10)/10:r.r});
  const mx=Math.max(...vals,metric==="p"?goal:metric==="sec"?10:10);
  const top=mx<=6?Math.ceil(mx):(()=>{const st=Math.pow(10,Math.floor(Math.log10(mx)));return Math.ceil(mx/st)*st})();
  const W=340,H=170,pr=30,pl=6,pt=18,pb=22,cw=W-pr-pl,ch=H-pt-pb,bw=cw/n;
  const fmt=v=>metric==="p"?fmtP(v):an(Math.round(v));
  let g="";[0,.5,1].forEach(f=>{const y=pt+ch-ch*f;g+=`<line class="gl" x1="${pl}" x2="${W-pr}" y1="${y}" y2="${y}"/><text x="${W-pr+4}" y="${y+3.5}" text-anchor="start">${fmt(top*f)}</text>`});
  if(metric==="p"){const y=pt+ch-ch*Math.min(1,goal/top);g+=`<line class="goal" x1="${pl}" x2="${W-pr}" y1="${y}" y2="${y}"/>`}
  let b="";vals.forEach((v,i)=>{const x=W-pr-(i+1)*bw,w=bw*.64,bx=x+bw*.18,h=v?Math.max(2,ch*Math.min(1,v/top)):0,y=pt+ch-h;const now=i===n-1;
    if(h)b+=`<rect class="bar${now?" now":""}${metric==="p"&&v>=goal?" met":""}" x="${bx.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="2"/>`;
    if((n-1-i)%(n>14?5:2)===0)b+=`<text x="${(bx+w/2).toFixed(1)}" y="${H-6}" text-anchor="middle">${now?"اليوم":an(ds[i].day)}</text>`;
    b+=`<rect class="hit" data-i="${i}" x="${x.toFixed(1)}" y="${pt}" width="${bw.toFixed(1)}" height="${ch}"/>`});
  chartSVG.last={ds,vals,metric};
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="نشاطك خلال ${an(n)} يومًا">${g}${b}</svg>`;
}
function renderStats(){
  flushStats(true);current=0;curPage=0;titleEl.textContent="الإحصائيات";document.title="الإحصائيات · مصحف التدبر";
  const td=dayRec(),all=Object.values(ST.days),sum=k=>all.reduce((a,x)=>a+(x[k]||0),0);
  const goal=goalPages(),pt=pagesOf(td),frac=pt/goal,left=Math.max(0,goal-pt);
  const uniq=seenCount(),pct=uniq/6236*100;
  const metric=store.get("stmetric","p"),n=store.get("stdays",14);
  view.innerHTML=`<div class="wrap pgx">
    <div class="pgx-h"><h1>إحصائياتي</h1><a class="back" href="#">→ الرئيسية</a></div>
    <section class="card todaycard">
      <div class="ringbox">
        ${ringSVG(frac,104,fmtP(pt),`من ${an(goal)} ${goal>2&&goal<11?"صفحات":"صفحة"}`)}
        <div class="todaytxt">
          <b>وِردك اليوم</b>
          <p class="note2">${frac>=1?"ما شاء الله، أتممت وردك اليوم.":pt>0?`بقي ${fmtP(left)} صفحة لإتمام وردك.`:"لم تبدأ وردك اليوم بعد."}</p>
          <div class="stepper" aria-label="الورد اليومي"><button type="button" id="gMinus" aria-label="إنقاص الورد">−</button><span>${an(goal)} ${goal>2&&goal<11?"صفحات":"صفحة"} يوميًا</span><button type="button" id="gPlus" aria-label="زيادة الورد">+</button></div>
        </div>
      </div>
      <div class="mini3">
        <div><b>${fmtN(td.r)}</b><small>آية اليوم</small></div>
        <div><b>${fmtDur(td.sec)}</b><small>وقت القراءة</small></div>
        <div><b>${an(streak())}</b><small>أيام متتالية</small></div>
      </div>
    </section>
    <section class="card">
      <div class="chead"><div class="seg sm" id="stMetric"><button type="button" data-m="p" aria-pressed="${metric==="p"}">صفحات</button><button type="button" data-m="r" aria-pressed="${metric==="r"}">آيات</button><button type="button" data-m="sec" aria-pressed="${metric==="sec"}">دقائق</button></div>
        <div class="seg sm" id="stDays"><button type="button" data-n="7" aria-pressed="${n===7}">${an(7)} أيام</button><button type="button" data-n="14" aria-pressed="${n===14}">${an(14)}</button><button type="button" data-n="30" aria-pressed="${n===30}">${an(30)}</button></div></div>
      <div id="chartBox">${chartSVG(metric,n)}</div>
      <p class="chtip" id="chTip">المس عمودًا لرؤية تفاصيل اليوم${metric==="p"?"، والخط المنقّط هو وردك":""}.</p>
    </section>
    <div class="tiles">
      <div class="tile hero"><small>الحسنات المقدّرة</small><b>${fmtN(sum("h"))}</b><em>اليوم ${fmtN(td.h)}، والله يضاعف لمن يشاء</em></div>
      <div class="tile"><small>مجموع الآيات</small><b>${fmtN(sum("r"))}</b></div>
      <div class="tile"><small>ما يعادل</small><b>${fmtP(all.reduce((a,x)=>a+pagesOf(x),0))}</b><em>صفحة</em></div>
      <div class="tile"><small>الوقت الإجمالي</small><b>${fmtDur(sum("sec"))}</b></div>
      <div class="tile"><small>آيات مسموعة</small><b>${fmtN(sum("l"))}</b></div>
    </div>
    <section class="card">
      <div class="khead"><b>تقدّم الختمة</b><span>${anD(pct.toFixed(1))}٪</span></div>
      <div class="khat" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct.toFixed(1)}"><i style="width:${Math.max(pct,uniq?1:0).toFixed(2)}%"></i></div>
      <p class="note2" style="margin-top:6px">${fmtN(uniq)} آية مختلفة من ${fmtN(6236)}</p>
    </section>
    <details class="card fold"><summary>عن الحسنات وطريقة الحساب</summary>
      <p class="hadith">«مَن قرأ حرفًا من كتاب الله فله به حسنة، والحسنة بعشر أمثالها»</p>
      <p class="note2">رواه الترمذي. الرقم تقدير تقريبي: عدد حروف الآيات المقروءة × ${an(10)}، والأجر عند الله وحده.</p>
      <p class="note2">تُحتسب الآية مقروءة حين تبقى أمامك مدة تكفي لقراءتها (نحو ${an(15)} حرفًا في الثانية)، مرة واحدة في اليوم. الصفحة = ما يعادل حروف صفحة من مصحف المدينة. الوقت يتوقف بعد ${an(3)} دقائق دون نشاط. البيانات على جهازك.</p>
    </details>
  </div>`;
  const setGoal=d=>{const g=Math.max(1,Math.min(40,goalPages()+d));save("goal",g);renderStats()};
  $("#gMinus").onclick=()=>setGoal(-1);$("#gPlus").onclick=()=>setGoal(1);
  $("#stMetric").onclick=e=>{const x=e.target.closest("[data-m]");if(x){store.set("stmetric",x.dataset.m);renderStats()}};
  $("#stDays").onclick=e=>{const x=e.target.closest("[data-n]");if(x){store.set("stdays",+x.dataset.n);renderStats()}};
  $("#chartBox").onclick=e=>{const h=e.target.closest(".hit");if(!h)return;const L=chartSVG.last,i=+h.dataset.i,d=new Date(L.ds[i].k+"T12:00:00"),v=L.vals[i];
    document.querySelectorAll("#chartBox .hit.sel").forEach(z=>z.classList.remove("sel"));h.classList.add("sel");
    let dl;try{dl=d.toLocaleDateString(DIGW?"ar-u-nu-latn":"ar-u-nu-arab",{weekday:"long",day:"numeric",month:"long"})}catch(x){dl=L.ds[i].k}
    $("#chTip").textContent=`${dl}: ${L.metric==="p"?fmtP(v)+" صفحة":L.metric==="sec"?an(v)+" دقيقة":an(v)+" آية"}`};
  window.scrollTo(0,0);
}

/* ---------- Memorization home (v4: review first, filters, live search) ---------- */
let hzF=store.get("hzf","all"),hzQ="";
const ICO={
  listen:'<svg viewBox="0 0 24 24"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/></svg>',
  recite:'<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  review:'<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4h4"/><path d="M12 8v4l3 2"/></svg>',
  mask:'<svg viewBox="0 0 24 24"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><path d="M4 4l16 16"/></svg>',
  rep:'<svg viewBox="0 0 24 24"><path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/></svg>',
  quiz:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6"/><circle cx="12" cy="17" r=".6"/></svg>',
  rec:'<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>'};
/* ---------- Memorization home (v5: one current surah + saved position, my memorized list, pickers) ---------- */
const hzCur=()=>{const k=Object.keys(HZ).find(s=>HZ[s].st===1);return k?+k:0};
function setCurrent(s){const prev=hzCur();Object.keys(HZ).forEach(k=>{if(HZ[k].st===1&&+k!==s){store.set("hzat"+k,HZ[k].at||1);delete HZ[k]}});
  HZ[s]={st:1,at:(HZ[s]&&HZ[s].st===1&&HZ[s].at)||store.get("hzat"+s,1)||1};hzSave();return prev&&prev!==s?prev:0}
function hzContinue(s){store.set("hzg"+s,0);store.set("hztab3","listen");location.hash="hifz-"+s}
function renderHifzHome(){
  current=0;curPage=0;titleEl.textContent="الحفظ";document.title="الحفظ والمراجعة · مصحف التدبر";
  const desc=store.get("order","asc")==="desc",ids=Object.keys(HZ).map(Number),mem=ids.filter(s=>HZ[s].st===2).sort((a,b)=>desc?b-a:a-b),due=hzDue(),cur=hzCur();
  const mv=mem.reduce((a,s)=>a+META[s-1][4],0),pct=mv/6236;
  let curHtml;
  if(cur){const N=META[cur-1][4],at=Math.min(N,HZ[cur].at||1),done=(at-1)/N;
    curHtml=`<section class="card curcard">
      <div class="chead2"><h2>سورتي الحالية</h2><button class="btn sm" type="button" id="chgCur">تغيير</button></div>
      <a class="currow" href="#hifz-${cur}"><span class="sname">سورة ${META[cur-1][1]}</span><small>${at>1?`وصلتَ إلى الآية ${an(at)} من ${an(N)}`:`${an(N)} آية، من البداية`}</small></a>
      <div class="khat"><i style="width:${(done*100).toFixed(1)}%"></i></div>
      <button class="btn gold wide" type="button" id="contCur">تابع الحفظ من الآية ${an(at)}</button>
    </section>`}
  else curHtml=`<section class="card curcard empty"><h2>سورتي الحالية</h2><p class="note2">اختر السورة التي تحفظها الآن، وسيحفظ التطبيق موضعك فيها.</p><button class="btn gold wide" type="button" id="chgCur">اختر سورة لحفظها</button></section>`;
  view.innerHTML=`<div class="wrap pgx">
    <div class="pgx-h"><h1>الحفظ والمراجعة</h1><a class="back" href="#">→ الرئيسية</a></div>
    ${curHtml}
    ${due.length?`<section class="card duecard"><h2>للمراجعة اليوم <span class="pill due">${an(due.length)}</span></h2><ul class="hzlist">${due.map(s=>`<li><a class="hzrow" href="#hifz-${s}"><span class="num">${STARP}<b>${an(s)}</b></span><span class="meta"><span class="sname">سورة ${META[s-1][1]}</span></span><span class="btn gold sm">راجِع</span></a></li>`).join("")}</ul></section>`:""}
    <section class="card">
      <div class="chead2"><h2>محفوظاتي <span class="pill">${an(mem.length)}</span></h2><div class="btns">${mem.length>1?`<button class="ordbtn" type="button" id="memOrd" aria-label="عكس الترتيب"><svg viewBox="0 0 24 24"><path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/></svg>${desc?"من الناس":"من الفاتحة"}</button>`:""}<button class="btn sm" type="button" id="addMem">+ إضافة سور</button></div></div>
      <div class="ringbox" style="margin:2px 0 6px">${ringSVG(pct,64,anD((pct*100).toFixed(pct>0&&pct<.01?1:0))+"٪","")}<p class="note2">${fmtN(mv)} آية محفوظة من ${fmtN(6236)}</p></div>
      ${mem.length?`<ul class="hzlist" id="memList">${mem.map(s=>`<li data-s="${s}"><a class="hzrow" href="#hifz-${s}"><span class="num">${STARP}<b>${an(s)}</b></span><span class="meta"><span class="sname">سورة ${META[s-1][1]}</span><br><span class="smeta">${HZ[s].due<=today()?"للمراجعة اليوم":`المراجعة بعد ${an(daysUntil(HZ[s].due))} يوم`}</span></span></a><button class="xbtn" type="button" data-rm="${s}" aria-label="إزالة سورة ${META[s-1][1]} من المحفوظات">×</button></li>`).join("")}</ul>`
        :`<p class="note2">أضف السور التي تحفظها مسبقًا، وسيذكّرك التطبيق بمراجعتها في الوقت المناسب.</p>`}
    </section>
  </div>`;
  $("#chgCur").onclick=()=>openPicker("one");
  if($("#contCur"))$("#contCur").onclick=()=>hzContinue(cur);
  $("#addMem").onclick=()=>openPicker("many");
  const mo=$("#memOrd");if(mo)mo.onclick=()=>{save("order",desc?"asc":"desc");renderHifzHome()};
  const ml=$("#memList");if(ml)ml.onclick=e=>{const x=e.target.closest("button");if(!x)return;const li=x.closest("li"),s=+li.dataset.s;
    if(x.dataset.rm){e.preventDefault();li.innerHTML=`<div class="rmask"><span>إزالة سورة ${META[s-1][1]} من المحفوظات؟</span><button class="btn danger sm" type="button" data-yes>إزالة</button><button class="btn sm" type="button" data-no>إلغاء</button></div>`;return}
    if(x.hasAttribute("data-yes")){delete HZ[s];hzSave();toast("أُزيلت من المحفوظات")}
    renderHifzHome()};
  window.scrollTo(0,0);
}
/* Surah picker: "one" = choose the surah being memorized, "many" = tick the surahs already memorized */
function closePicker(){$("#picker").hidden=true;$("#pscrim").hidden=true}
function openPicker(modeP){
  const pk=$("#picker"),cur=hzCur();
  const sel=new Set(modeP==="many"?Object.keys(HZ).map(Number).filter(s=>HZ[s].st===2):[]);
  let q="";
  pk.innerHTML=`<div class="wrap"><div class="sgrip"></div>
    <div class="shd"><span class="ref">${modeP==="one"?"اختر السورة التي تحفظها الآن":"حدّد السور التي تحفظها"}</span><button class="ib" type="button" id="pkClose" aria-label="إغلاق">${ICON.close}</button></div>
    <div class="pkbar"><input class="filter" id="pkSearch" type="search" placeholder="ابحث عن سورة بالاسم أو الرقم" autocomplete="off"><button class="ordbtn" type="button" id="pkOrd" aria-label="عكس ترتيب السور"><svg viewBox="0 0 24 24"><path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/></svg><span></span></button></div>
    ${modeP==="many"?`<div class="chips" id="pkQuick" style="margin:8px 0"><button type="button" data-r="78-114">جزء عمّ</button><button type="button" data-r="67-77">جزء تبارك</button><button type="button" data-r="clear">إلغاء التحديد</button></div>`:""}
    <ul class="pklist" id="pkList"></ul>
    ${modeP==="many"?`<div class="pkfoot"><button class="btn gold wide" type="button" id="pkSave"></button></div>`:""}
  </div>`;
  const draw=()=>{const nq=norm(q),order=store.get("order","asc"),list=order==="desc"?META.slice().reverse():META;
    $("#pkList").innerHTML=list.filter(m=>!q||String(m[0])===q.trim()||norm(m[1]).includes(nq)||m[2].toLowerCase().includes(q.toLowerCase())).map(m=>{
      const s=m[0],on=modeP==="many"?sel.has(s):s===cur,tag=modeP==="one"&&HZ[s]&&HZ[s].st===2?'<span class="pill mem">محفوظة</span>':"";
      return `<li><button type="button" class="pkrow${on?" on":""}" data-s="${s}" aria-pressed="${on}"><span class="ck" aria-hidden="true"></span><span class="meta"><span class="sname">${an(s)}. ${m[1]}</span><small>${an(m[4])} آية</small></span>${tag}</button></li>`}).join("");
    const sv=$("#pkSave");if(sv)sv.textContent=`حفظ (${an(sel.size)} سورة)`};
  const ordLbl=()=>{$("#pkOrd span").textContent=store.get("order","asc")==="desc"?"من الناس":"من الفاتحة"};ordLbl();
  $("#pkOrd").onclick=()=>{save("order",store.get("order","asc")==="desc"?"asc":"desc");ordLbl();draw();$("#pkList").scrollTop=0};
  draw();pk.hidden=false;$("#pscrim").hidden=false;
  $("#pkClose").onclick=closePicker;
  $("#pkSearch").oninput=e=>{q=e.target.value;draw()};
  $("#pkList").onclick=e=>{const x=e.target.closest(".pkrow");if(!x)return;const s=+x.dataset.s;
    if(modeP==="one"){const prev=setCurrent(s);closePicker();toast(prev?`سورتك الحالية الآن: ${META[s-1][1]} (أُزيلت ${META[prev-1][1]})`:`سورتك الحالية: ${META[s-1][1]}`);renderHifzHome();return}
    if(sel.has(s))sel.delete(s);else sel.add(s);x.classList.toggle("on");x.setAttribute("aria-pressed",String(sel.has(s)));$("#pkSave").textContent=`حفظ (${an(sel.size)} سورة)`};
  const qk=$("#pkQuick");if(qk)qk.onclick=e=>{const x=e.target.closest("[data-r]");if(!x)return;if(x.dataset.r==="clear")sel.clear();else{const [a,b]=x.dataset.r.split("-").map(Number);for(let s=a;s<=b;s++)sel.add(s)}draw()};
  const sv=$("#pkSave");if(sv)sv.onclick=()=>{let i=0,added=0,removed=0;
    Object.keys(HZ).map(Number).forEach(s=>{if(HZ[s].st===2&&!sel.has(s)){delete HZ[s];removed++}});
    [...sel].sort((a,b)=>a-b).forEach(s=>{if(!HZ[s]||HZ[s].st!==2){HZ[s]={st:2,box:0,due:addDays(1+(i++%7))};added++}});
    hzSave();closePicker();toast(added||removed?`تم: ${added?`أُضيفت ${an(added)}`:""}${added&&removed?"، ":""}${removed?`أُزيلت ${an(removed)}`:""}`:"لم يتغيّر شيء");renderHifzHome()};
}

/* ---------- Memorization surah page (v6: three steps — استماع, تسميع, مراجعة) ---------- */
async function renderHifzSurah(n){
  current=0;curPage=0;hzS=n;rvChain=null;const m=META[n-1];titleEl.textContent="حفظ "+m[1];document.title="حفظ سورة "+m[1]+" · مصحف التدبر";
  view.innerHTML=`<div class="wrap"><div class="loading">جارٍ التحميل…</div></div>`;
  let data;try{data=await loadSurah(n)}catch(e){view.innerHTML=`<div class="wrap"><div class="loading">تعذّر التحميل. تحقّق من الاتصال.</div></div>`;return}
  if(hzS!==n)return;
  const N=data.v.length,h=HZ[n],st=h?h.st:0;let tab=store.get("hztab3","listen");if(!["listen","recite","review"].includes(tab))tab="listen";
  const due=h&&h.st===2&&h.due<=today();
  const sub=st===1?`قيد الحفظ · حفظتَ ${an(hzLearned(n,N))} من ${an(N)} آية`:st===2?(due?"حان وقت مراجعتها":`محفوظة · المراجعة بعد ${an(daysUntil(h.due))} يوم`):`${an(N)} آية · اختر الآيات وابدأ بالاستماع`;
  view.innerHTML=`<div class="wrap pgx hzpage">
    <div class="hzhead">
      <a class="back" href="#hifz">→ الحفظ</a>
      <div class="hzname"><span class="sname">سورة ${m[1]}</span><small>${sub}</small></div>
    </div>
    <div class="hztabs" id="hzTab" role="tablist">
      ${[["listen","استماع","١"],["recite","تسميع","٢"],["review","مراجعة",""]].map(([k,l,num])=>`<button type="button" role="tab" data-t="${k}" aria-selected="${tab===k}">${num?`<em>${an(k==="listen"?1:2)}</em>`:""}${ICO[k]}<span>${l}</span></button>`).join("")}
    </div>
    <div id="hzBody"></div>
  </div>`;
  $("#hzTab").onclick=e=>{const x=e.target.closest("[data-t]");if(x)hzSwitch(x.dataset.t)};
  ({listen:drawListen,recite:drawRecite,review:drawReview}[tab])(n,data);window.scrollTo(0,0);
}

/* ---------- Settings (v4: grouped rows, live preview) ---------- */
/* ---------- Bookmarks page (from the ⋯ menu) ---------- */
async function renderMarks(){
  current=0;curPage=0;document.documentElement.classList.remove("pagemode");titleEl.textContent="العلامات";document.title="العلامات المحفوظة · مصحف التدبر";
  const list=marks.slice().sort((a,b)=>aid(a[0],a[1])-aid(b[0],b[1]));
  const row=m=>`<li class="mkrow"><button class="mkgo" type="button" data-go="${m[0]}-${m[1]}"><span class="mkref"><b>سورة ${META[m[0]-1][1]}</b><small>الآية ${an(m[1])} · الصفحة ${an(pageOf(m[0],m[1]))}</small></span><span class="mktxt" data-t="${m[0]}:${m[1]}">${esc(verseText(m[0],m[1]))}</span></button>
    <button class="mkdel" type="button" data-del="${m[0]}:${m[1]}" aria-label="حذف العلامة">×</button></li>`;
  view.innerHTML=`<div class="wrap pgx"><div class="pgx-h"><h1>العلامات المحفوظة</h1><a class="back" href="#">→ الرئيسية</a></div>
    ${list.length?`<ul class="mklist">${list.map(row).join("")}</ul>`:`<section class="card"><p class="note2">لا توجد علامات بعد. اضغط على «علامة» تحت أي آية (أو اضغط مطولًا على الآية في وضع الصفحات) لحفظها هنا.</p></section>`}</div>`;
  view.onclick=e=>{const d=e.target.closest("[data-del]");if(!d)return;e.stopPropagation();const [s,v]=d.dataset.del.split(":").map(Number);
    marks=marks.filter(m=>!(m[0]===s&&m[1]===v));save("marks",marks);toast("حُذفت العلامة");renderMarks()};
  /* verse text for surahs not loaded yet */
  for(const s of [...new Set(list.map(m=>m[0]))]){if(cache[s])continue;try{await loadSurah(s)}catch(e){continue}
    if(location.hash!=="#marks")return;document.querySelectorAll(`.mktxt[data-t^="${s}:"]`).forEach(el=>{const v=+el.dataset.t.split(":")[1];el.textContent=verseText(s,v)})}
}
/* ---------- Visitors: free public counter (Abacus, no account). Page reached by typing #admin after the address. ---------- */
const CNT="https://abacus.jasoncameron.dev",CNS="mushaf-tadabbur";
const cday=d=>"day-"+d.toISOString().slice(0,10).replace(/-/g,"");
let useMinuteHook=null; /* set below when this phone's minutes are sent to the counter */
const TSTEPS=[1,5,30,120]; /* minutes: steps of the "time per user" distribution on the admin page */
/* is the app really being used this minute? recitation playing, or screen touched recently: within 10 minutes
   while reading the Quran (reading a page without touching takes time), within 2 minutes elsewhere */
const inUse=()=>{if(player.s&&!audioPaused())return true;const reading=!!current||!!curPage||/^#hifz-\d/.test(location.hash);return Date.now()-lastAct<(reading?600000:120000)};
/* each request gives up after 6 s, so one slow answer never blocks the page */
async function cget(k){const ac=new AbortController(),t=setTimeout(()=>ac.abort(),6000);
  try{const r=await fetch(`${CNT}/get/${CNS}/${k}`,{cache:"no-store",signal:ac.signal});if(r.status===404)return 0;if(!r.ok)return null;return +(await r.json()).value||0}catch(e){return null}finally{clearTimeout(t)}}
async function renderAdmin(){
  current=0;curPage=0;titleEl.textContent="الزوار";document.title="الزوار · مصحف التدبر";store.set("owner",1);
  view.innerHTML=`<div class="wrap pgx"><div class="pgx-h"><h1>الزوار</h1><a class="back" href="#">→ الرئيسية</a></div><div id="adOut"><p class="note2">جارٍ التحميل…</p></div>
    <p class="note2">زياراتك من هذا الهاتف لا تُحتسب، والأرقام أعلاه للآخرين فقط.<br>على الآيفون، التطبيق المثبّت على الشاشة الرئيسية منفصل عن Safari: افتح هذه الصفحة مرة من داخله أيضًا، بالضغط 5 مرات متتالية على شعار التطبيق في الأعلى.</p></div>`;
  const days=[...Array(7)].map((_,i)=>new Date(Date.now()-(6-i)*864e5)),K=d=>cday(d).slice(4);
  const fmtMin=m=>m===null||m===undefined?"–":m<60?`${m} د`:`${Math.floor(m/60)} س ${m%60} د`;
  /* average from minute counts, shown in minutes and seconds (never a rounded "0 min") */
  const fmtAvg=(m,u)=>{if(!u||m==null)return "–";const sec=Math.round(m*60/u);return sec<60?`${sec} ث`:sec<3600?`${Math.floor(sec/60)} د ${sec%60} ث`:fmtMin(Math.round(sec/60))};
  const pct=(a,b)=>b?` (${Math.round(a/b*100)}٪)`:"";
  const draw=(D,stamp)=>{const out=$("#adOut");if(!out||!D)return;const v=x=>x===null||x===undefined?"–":String(x);
    const t=D.per[6]||{},max=Math.max(1,...D.per.map(x=>x.u||0)),maxm=Math.max(1,...D.per.map(x=>x.m||0));
    const k=(n,l,sub)=>`<div class="adk"><b>${n}</b><span>${l}</span>${sub?`<small>${sub}</small>`:""}</div>`;
    out.innerHTML=`<h2 class="h2x" style="margin:4px 4px 10px">اليوم</h2>
      <section class="card adgrid">${k(v(t.u),"زائر اليوم")}${k(v(t.n),"زائر جديد")}${k(v(t.r)+pct(t.r||0,t.u),"عاد مرة أخرى")}${k(fmtAvg(t.m,t.u),"متوسط الوقت لكل زائر")}</section>
      <h2 class="h2x" style="margin:22px 4px 10px">أمس</h2>
      ${(()=>{const y=D.per[5]||{};return `<section class="card adgrid">${k(v(y.u),"زائر أمس")}${k(v(y.n),"زائر جديد")}${k(v(y.r)+pct(y.r||0,y.u),"عاد مرة أخرى")}${k(fmtAvg(y.m,y.u),"متوسط الوقت لكل زائر")}</section>`})()}
      <h2 class="h2x" style="margin:22px 4px 10px">منذ البداية</h2>
      <section class="card adgrid">${k(v(D.users),"مستخدم")}${k(v(D.opens),"مرة فتح")}${k(fmtMin(D.minutes),"إجمالي وقت الاستخدام")}${k(fmtAvg(D.minutes,D.users),"متوسط لكل مستخدم")}</section>
      <h2 class="h2x" style="margin:22px 4px 10px">وقتك أنت (هذا الهاتف)</h2>
      ${(()=>{const m=store.get("myday",{}),key=d=>d.toISOString().slice(0,10).replace(/-/g,""),w=days.reduce((t,d)=>t+(m[key(d)]||0),0);
        return `<section class="card adgrid">${k(fmtMin(Math.round(m[key(days[6])]||0)),"اليوم")}${k(fmtMin(Math.round(m[key(days[5])]||0)),"أمس")}${k(fmtMin(Math.round(w)),"آخر 7 أيام")}</section>`})()}
      <h2 class="h2x" style="margin:22px 4px 10px">الوقت لكل زائر</h2>
      <section class="card"><div class="seg sm addays">${days.map((d,i)=>`<button type="button" data-di="${i}" aria-pressed="${i===D.sel}">${i===6?"اليوم":i===5?"أمس":d.getDate()+"/"+(d.getMonth()+1)}</button>`).join("")}</div>
      ${(()=>{const x=D.per[D.sel]||{},T=x.td;if(!T)return `<p class="note2">جارٍ التحميل…</p>`;
        const u=x.u||0,rows=[["أقل من دقيقة",Math.max(0,u-(T[1]||0))],["1 – 5 دقائق",(T[1]||0)-(T[5]||0)],["5 – 30 دقيقة",(T[5]||0)-(T[30]||0)],["30 د – ساعتان",(T[30]||0)-(T[120]||0)],["أكثر من ساعتين",T[120]||0]];
        const mx=Math.max(1,...rows.map(r=>r[1]));
        return `<div class="adtime">${rows.map(([l,n])=>`<div class="adt"><span>${l}</span><i><s style="width:${n/mx*100}%"></s></i><b>${n}${u?`<small> ${Math.round(n/u*100)}٪</small>`:""}</b></div>`).join("")}</div>
          <p class="note2">عدد زوار هذا اليوم حسب الوقت الذي قضاه كل واحد في التطبيق (القراءة والاستماع). يُحسب ابتداءً من 6/12.</p>`})()}</section>
      <h2 class="h2x" style="margin:22px 4px 10px">آخر 7 أيام</h2>
      <section class="card"><div class="adbars">${D.per.map((x,i)=>{const u=x.u||0,r=Math.min(u,x.r||0);return `<div class="adb" title="${u} زائر، ${r} عائد"><i style="height:${Math.max(2,u/max*100)}%"><s style="height:${u?r/u*100:0}%"></s></i><em>${u}</em></div>`}).join("")}</div>
      <div class="adax">${D.per.map((_,i)=>`<span>${i===6?"اليوم":days[i].getDate()+"/"+(days[i].getMonth()+1)}</span>`).join("")}</div>
      <div class="adleg"><span><i></i>جدد</span><span><i class="r"></i>عائدون</span></div></section>
      <h2 class="h2x" style="margin:22px 4px 10px">الوقت في التطبيق كل يوم</h2>
      <section class="card"><div class="adbars">${D.per.map(x=>{const m=x.m||0;return `<div class="adb" title="${fmtMin(m)}"><i style="height:${Math.max(2,m/maxm*100)}%"></i><em>${x.m==null?"–":fmtMin(m)}</em></div>`}).join("")}</div>
      <div class="adax">${D.per.map((_,i)=>`<span>${i===6?"اليوم":days[i].getDate()+"/"+(days[i].getMonth()+1)}</span>`).join("")}</div></section>
      <p class="note2">${stamp}<br>الزوار الجدد والعائدون ووقت الاستخدام تُحسب منذ تفعيلها اليوم.</p>`};
  const saved=store.get("adcache2",null);if(saved)draw(saved,"آخر أرقام محفوظة… جارٍ التحديث");
  const pool=async(keys)=>{const out=[];for(let i=0;i<keys.length;i+=6)out.push(...await Promise.all(keys.slice(i,i+6).map(cget)));return out};
  const [users,opens,minutes]=await pool(["users","opens","minutes"]);
  if(users===null&&opens===null){if(!saved){const o=$("#adOut");if(o)o.innerHTML=`<p class="note2">تعذّر الاتصال بالعدّاد. حاول لاحقًا.</p>`}return}
  const tk=K(days[6]),[tu,tn,tr,tm]=await pool(["day-"+tk,"new-"+tk,"ret-"+tk,"min-"+tk]);
  const D={users,opens,minutes,sel:6,per:(saved&&saved.per)||days.map(()=>({}))};D.per[6]={...D.per[6],u:tu,n:tn,r:tr,m:tm};draw(D,"جارٍ تحميل الأيام…");
  /* time per visitor for one day (the steps 1, 5, 30, 120 minutes reached that day) */
  async function loadDay(i){const r=await pool(TSTEPS.map(m=>"td"+m+"-"+K(days[i])));D.per[i].td={};TSTEPS.forEach((m,j)=>{D.per[i].td[m]=r[j]||0})}
  $("#adOut").addEventListener("click",async e=>{const b=e.target.closest("[data-di]");if(!b)return;D.sel=+b.dataset.di;draw(D,"جارٍ التحميل…");await loadDay(D.sel);draw(D,"محدَّث الآن")});
  const vals=await pool(days.slice(0,6).flatMap(d=>["day-"+K(d),"ret-"+K(d),"min-"+K(d)]));
  for(let i=0;i<6;i++)D.per[i]={...D.per[i],u:vals[i*3],r:vals[i*3+1],m:vals[i*3+2]};
  /* yesterday in full, and the time-per-user steps */
  const yk=K(days[5]),[yn,ym]=await pool(["new-"+yk,"min-"+yk]);D.per[5].n=yn;D.per[5].m=ym;
  await loadDay(D.sel);
  store.set("adcache2",D);draw(D,"محدَّث الآن");
}
function renderPrefs(){
  current=0;curPage=0;titleEl.textContent="الإعدادات";document.title="الإعدادات · مصحف التدبر";
  const th=store.get("theme",null)||"auto",ps=store.get("pagesound",true),ord=store.get("order","asc"),goal=goalPages();
  view.innerHTML=`<div class="wrap pgx">
    <div class="pgx-h"><h1>الإعدادات</h1><a class="back" href="#">→ الرئيسية</a></div>
    <h2 class="h2x">المظهر</h2>
    <section class="card"><div class="seg" id="pfTheme"><button type="button" data-t="auto" aria-pressed="${th==="auto"}">تلقائي</button><button type="button" data-t="light" aria-pressed="${th==="light"}">فاتح</button><button type="button" data-t="dark" aria-pressed="${th==="dark"}">داكن</button></div></section>
    <h2 class="h2x">القراءة</h2>
    <section class="card">
      <div class="row"><span>حجم خط الآيات<small>في وضع «آية بآية»</small></span><div class="stepper"><button type="button" id="pfMinus" aria-label="تصغير">−</button><span id="pfSize">${an(Math.round(qsize/1.75*100))}٪</span><button type="button" id="pfPlus" aria-label="تكبير">+</button></div></div>
      <p class="preview" id="pfPrev">بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ</p>
      <div class="row"><button class="swbtn" type="button" id="pfStrict" role="switch" aria-checked="${store.get("strict",false)}"><span>تسميع صارم<small>لا يُقبل أي خطأ (افتراضيًا يُتسامح مع أخطاء قليلة)</small></span><i class="sw"></i></button></div>
      ${true?`<div class="row"><span>خط صفحات المصحف<small>مصحف المدينة: الصفحات والأسطر كما في المصحف المطبوع</small></span><div class="seg sm" id="pfFont"><button type="button" data-f="madinah" aria-pressed="${qpcOn()}">مصحف المدينة</button><button type="button" data-f="app" aria-pressed="${!qpcOn()}">كلمات متباعدة</button></div></div>`:""}
      <div class="row"><button class="swbtn" type="button" id="pfSound" role="switch" aria-checked="${ps}"><span>صوت تقليب الصفحة<small>في وضع صفحات المصحف</small></span><i class="sw"></i></button></div>
      <div class="row"><span>الفاصل بين الآيات<small>عند الاستماع إلى التلاوة</small></span><div class="seg sm" id="pfGap">${GAPS.map(g=>`<button type="button" data-g="${g}" aria-pressed="${gapSec()===g}">${g?anD(String(g)):an(0)}</button>`).join("")}</div></div>
      <div class="row"><span>الأرقام<small>أرقام الآيات والصفحات والإحصائيات</small></span><div class="seg sm" id="pfDig"><button type="button" data-d="east" aria-pressed="${!DIGW}">١٢٣</button><button type="button" data-d="west" aria-pressed="${DIGW}">123</button></div></div>
      <div class="row"><span>ترتيب السور</span><div class="seg sm" id="pfOrd"><button type="button" data-o="asc" aria-pressed="${ord==="asc"}">من الفاتحة</button><button type="button" data-o="desc" aria-pressed="${ord==="desc"}">من الناس</button></div></div>
      <div class="row"><span>الورد اليومي<small>يظهر في الإحصائيات</small></span><div class="stepper"><button type="button" id="pfGm" aria-label="إنقاص">−</button><span id="pfGoal">${an(goal)} ص</span><button type="button" id="pfGp" aria-label="زيادة">+</button></div></div>
    </section>
    <h2 class="h2x">البيانات</h2>
    <section class="card">
      <div class="row"><span>مسح الإحصائيات<small>الآيات، الوقت، الحسنات المقدّرة</small></span><span class="btns" style="flex:none" id="clrSt"><button class="btn danger sm" type="button" data-ask>مسح</button></span></div>
      <div class="row"><span>مسح بيانات الحفظ<small>السور المحفوظة ومواعيد المراجعة</small></span><span class="btns" style="flex:none" id="clrHz"><button class="btn danger sm" type="button" data-ask>مسح</button></span></div>
    </section>
    <details class="card fold"><summary>عن التطبيق</summary><p class="note2">النص بالرسم العثماني من موسوعة القرآن الكريم. التفاسير: الميسر، السعدي، ابن كثير. التلاوات من EveryAyah.com. تقسيم الصفحات والأجزاء والأحزاب وفق مصحف المدينة. بياناتك محفوظة على جهازك.</p></details>
  </div>`;
  $("#pfTheme").onclick=e=>{const x=e.target.closest("[data-t]");if(!x)return;const t=x.dataset.t==="auto"?null:x.dataset.t;save("theme",t);applyTheme(t);$("#pfTheme").querySelectorAll("button").forEach(z=>z.setAttribute("aria-pressed",String(z===x)))};
  const pff=$("#pfFont");if(pff)pff.onclick=e=>{const x=e.target.closest("[data-f]");if(!x)return;store.set("pfont",x.dataset.f);pff.querySelectorAll("button").forEach(z=>z.setAttribute("aria-pressed",String(z===x)));toast(x.dataset.f==="madinah"?"خط مصحف المدينة في وضع الصفحات":"الخط ذو الكلمات المتباعدة في وضع الصفحات")};
  $("#pfStrict").onclick=()=>{const on=!store.get("strict",false);store.set("strict",on);$("#pfStrict").setAttribute("aria-checked",String(on));toast(on?"التسميع الصارم مفعّل":"التسميع المتسامح مفعّل")};
  $("#pfSound").onclick=()=>{const on=!store.get("pagesound",true);save("pagesound",on);$("#pfSound").setAttribute("aria-checked",String(on));if(on)pageSound()};
  $("#pfOrd").onclick=e=>{const x=e.target.closest("[data-o]");if(!x)return;save("order",x.dataset.o);$("#pfOrd").querySelectorAll("button").forEach(z=>z.setAttribute("aria-pressed",String(z===x)))};
  $("#pfGap").onclick=e=>{const x=e.target.closest("[data-g]");if(!x)return;save("gap",+x.dataset.g);$("#pfGap").querySelectorAll("button").forEach(z=>z.setAttribute("aria-pressed",String(z===x)));updateGapBtn()};
  $("#pfDig").onclick=e=>{const x=e.target.closest("[data-d]");if(!x)return;save("digits",x.dataset.d);DIGW=x.dataset.d==="west";renderPrefs()};
  const sz=d=>{setSize(d);$("#pfSize").textContent=an(Math.round(qsize/1.75*100))+"٪"};
  $("#pfMinus").onclick=()=>sz(-.15);$("#pfPlus").onclick=()=>sz(.15);
  const gl=d=>{const g=Math.max(1,Math.min(40,goalPages()+d));save("goal",g);$("#pfGoal").textContent=an(g)+" ص"};
  $("#pfGm").onclick=()=>gl(-1);$("#pfGp").onclick=()=>gl(1);
  const confirmBox=(id,fn,msg)=>{const box=$(id);box.onclick=e=>{const x=e.target.closest("button");if(!x)return;
    if(x.hasAttribute("data-ask")){box.innerHTML=`<button class="btn danger sm" type="button" data-yes>تأكيد</button><button class="btn sm" type="button" data-no>إلغاء</button>`;return}
    if(x.hasAttribute("data-yes")){fn();toast(msg)}box.innerHTML=`<button class="btn danger sm" type="button" data-ask>مسح</button>`}};
  confirmBox("#clrSt",()=>{ST={days:{},seen:"",td:{d:"",ids:[],lids:[]}};SEEN=new Uint8Array(780);tdRead=new Set();tdListen=new Set();flushStats(true)},"تم مسح الإحصائيات");
  confirmBox("#clrHz",()=>{HZ={};hzSave()},"تم مسح بيانات الحفظ");
  window.scrollTo(0,0);
}

/* ---------- More menu ---------- */
function closeMenu(){const m=$("#menu");if(!m.hidden){m.hidden=true;$("#btnMore").setAttribute("aria-expanded","false")}}
$("#mInstall").onclick=()=>{closeMenu();installHelp()};
$("#btnMore").onclick=e=>{e.stopPropagation();const m=$("#menu");m.hidden=!m.hidden;$("#btnMore").setAttribute("aria-expanded",String(!m.hidden));
  const r=$(".bar").getBoundingClientRect();m.style.top=(r.bottom+6)+"px"};
document.addEventListener("click",e=>{if(!e.target.closest("#menu")&&!e.target.closest("#btnMore"))closeMenu()});
$("#menu").addEventListener("click",e=>{if(e.target.closest("a"))closeMenu()});
$("#mTheme").onclick=()=>{const dark=$("#mTheme").getAttribute("aria-checked")==="true";const t=dark?"light":"dark";save("theme",t);applyTheme(t)};


/* ---------- Routing ---------- */
function go(s,v){$("#panel").hidden=true;closeSheet();
  if(mode==="pages"){const p=pageOf(s,v);pendingFlash=v>1?[s,v]:null;const h="p"+p;if(location.hash==="#"+h)route();else location.hash=h;return}
  const h="s"+s+"-"+v;if(location.hash==="#"+h)route();else location.hash=h}
document.addEventListener("click",e=>{const pb=e.target.closest("[data-page]");if(pb&&!pb.disabled){closeSheet();const np=+pb.dataset.page;if(curPage&&Math.abs(np-curPage)===1){swipeDir=np-curPage;pageSound();location.replace("#p"+np)}else location.hash="p"+np;return}
  const bm=e.target.closest("[data-bas]");if(bm&&!bm.closest("#pbody")){basTap(+bm.dataset.bas);return}
  const b=e.target.closest("[data-go]");if(!b)return;const [s,v]=b.dataset.go.split("-").map(Number);go(s,v)});
function basTap(n){if(player.s===n&&player.bas){stopAudio();return}playVerse(n,1,{bas:true})}
$("#home").onclick=()=>{if(location.hash){location.hash=""}else renderHome()};
function route(){closeMenu();closePicker();stopRec();rec=null;const pm=location.hash.match(/^#p(\d{1,3})$/);if(pm){renderPage(+pm[1]);return}
  curPage=0;document.documentElement.classList.remove("pagemode");
  const h=location.hash;
  if(h==="#admin"){closeSheet();stopAudio();current=0;renderAdmin();return}
  if(h==="#marks"){closeSheet();current=0;curPage=0;renderMarks();return}
  if(h==="#stats"||h==="#hifz"||h==="#prefs"){closeSheet();stopAudio();current=0;({"#stats":renderStats,"#hifz":renderHifzHome,"#prefs":renderPrefs})[h]();return}
  const hz=h.match(/^#hifz-(\d{1,3})$/);if(hz&&+hz[1]>=1&&+hz[1]<=114){closeSheet();stopAudio();current=0;renderHifzSurah(+hz[1]);return}
  closeSheet();const m=location.hash.match(/^#s(\d{1,3})-(\d{1,3})$/);
  /* in mushaf mode a verse address (Back button, old link, audio crossing a surah) opens its page, never the line view */
  if(m&&mode==="pages"&&+m[1]>=1&&+m[1]<=114){const s=+m[1],v=Math.max(1,Math.min(+m[2],META[s-1][4]));pendingFlash=v>1?[s,v]:null;location.replace("#p"+pageOf(s,v));return}
  if(m&&+m[1]>=1&&+m[1]<=114)renderSurah(+m[1],+m[2]);else{current=0;stopAudio();renderHome()}}
window.addEventListener("hashchange",route);
const prog=$("#progress"),toTop=$("#toTop");
function onScroll(){if(curPage){prog.hidden=false;prog.firstChild.style.width=(curPage/604*100)+"%";toTop.hidden=scrollY<900;return}
  const reading=!!current&&!!$("#verses");prog.hidden=!reading;
  const h=document.documentElement.scrollHeight-innerHeight;const p=h>0?Math.min(1,scrollY/h):0;
  if(reading)prog.firstChild.style.width=(p*100)+"%";toTop.hidden=scrollY<900}
addEventListener("scroll",onScroll,{passive:true});
toTop.onclick=()=>scrollTo({top:0,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
setInterval(onScroll,1000);
updateModeBtn();
route();
connectCloud();

try{if(STANDALONE&&navigator.storage&&navigator.storage.persist&&!/Firefox/.test(navigator.userAgent))navigator.storage.persisted().then(p=>{if(!p)navigator.storage.persist()})}catch(e){}
try{if(sessionStorage.getItem("mt_migr")){sessionStorage.removeItem("mt_migr");setTimeout(()=>toast("تم نقل تقدّمك وإعداداتك"),900)}}catch(e){}

/* audience: anonymous counts (one per phone, one per opening, one per phone per day); the owner's phone is not counted */
try{if(STANDALONE&&/\.vercel\.app$/.test(location.hostname)){
  window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};const va=document.createElement("script");va.defer=true;va.src="/_vercel/insights/script.js";document.head.appendChild(va);
  if(!store.get("owner",0)&&location.hash!=="#admin"){const hit=k=>fetch(`${CNT}/hit/${CNS}/${k}`,{keepalive:true}).catch(()=>{});
    const d=cday(new Date()),first=!store.get("counted",0);
    if(first){store.set("counted",1);hit("users");hit("new-"+d.slice(4))}
    if(!sessionStorage.getItem("mt_hit")){sessionStorage.setItem("mt_hit","1");hit("opens")}
    if(store.get("cday","")!==d){if(!first)hit("ret-"+d.slice(4));store.set("cday",d);hit(d)}
    /* time of use, measured with the clock (not by counting ticks): every second of real use is added up
       and kept on the phone between visits, and one count is sent for each full minute reached. Before, a visit
       of 50 s counted 0 and the first minute of every visit was lost: the averages were far too low. */
    useMinuteHook=()=>{const dd=cday(new Date());hit("minutes");hit("min-"+dd.slice(4));
      /* time per visitor for this day: this phone's minutes today, and a signal when it passes each step */
      const dm=store.get("dmin",{d:"",m:0}),today=dd.slice(4),n=(dm.d===today?dm.m:0)+1;store.set("dmin",{d:today,m:n});if(TSTEPS.includes(n))hit("td"+n+"-"+today);
      /* time per user, anonymously: this phone's own total, and a signal the first time it passes each step */
      const mine=+store.get("mymin",0)+1;store.set("mymin",mine);if(TSTEPS.includes(mine))hit("tot-"+mine)};}}}catch(e){}



/* ---------- Time of use, measured with the clock ----------
   Counted: the reciter playing (even screen off), or the screen on and touched/scrolled recently
   (10 min while reading the Quran, 2 min elsewhere). The seconds add up across visits. */
try{(()=>{let last=Date.now(),wasOn=true;
  const step=()=>{const now=Date.now(),dt=Math.min((now-last)/1000,7200);last=now;
    const playing=!!(player.s&&!audioPaused()),on=playing||(!document.hidden&&inUse());
    /* the time since the last check counts if the app was in use at its start and is still in use now */
    if(on&&wasOn&&dt>0){
      const dk=new Date().toISOString().slice(0,10).replace(/-/g,""),m=store.get("myday",{});m[dk]=(m[dk]||0)+dt/60;
      const keys=Object.keys(m).sort();while(keys.length>30)delete m[keys.shift()];store.set("myday",m);
      let acc=+store.get("usesec",0)+dt;while(acc>=60){acc-=60;if(useMinuteHook)useMinuteHook()}store.set("usesec",acc)}
    wasOn=on};
  setInterval(step,15000);document.addEventListener("visibilitychange",step);addEventListener("pagehide",step);
  ["touchstart","click","scroll","keydown"].forEach(ev=>addEventListener(ev,()=>{if(!wasOn)step()},{passive:true,capture:true}))})()}catch(e){}

/* offline cache: the Quran text, tafsir, fonts and recently heard verses are kept on the phone (faster, works without network) */
try{if(STANDALONE&&"serviceWorker" in navigator&&/\.vercel\.app$|^localhost$/.test(location.hostname))addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}))}catch(e){}

/* ---------- Home-screen install: no Safari bars, full-screen mushaf ---------- */
const isIOS=/iPhone|iPad|iPod/.test(navigator.userAgent)||(/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
const isInstalled=()=>navigator.standalone===true||matchMedia("(display-mode: standalone)").matches;
let installEvt=null;addEventListener("beforeinstallprompt",e=>{e.preventDefault();installEvt=e;if(!current&&!curPage&&!location.hash)installCard()});
/* the home-screen app has its own storage on iPhone: the address it is added with carries this browser's progress and settings */
function carryData(){try{const d={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith("mt_")&&k!=="mt_owner"&&k!=="mt_counted"&&k!=="mt_cday")d[k]=localStorage.getItem(k)}
  if(!Object.keys(d).length)return;const enc=btoa(unescape(encodeURIComponent(JSON.stringify(d)))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
  history.replaceState(null,"",location.pathname+"#mig="+enc)}catch(e){}}
/* install guide in Arabic, English and French (tabs) */
const SHARE_IC=`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>`;
const DOTS_IC=`<b>⋮</b>`;
const INST={
 ar:{dir:"rtl",tab:"العربية",t:"ثبّت مصحف التدبر على هاتفك",p:"مجاني، يفتح بملء الشاشة بلا أشرطة المتصفح، ويعمل دون إنترنت. وتنتقل معه قراءتك وإعداداتك.",
  ios:[`في متصفحك (Safari أو Chrome أو غيرهما) اضغط زر <b>المشاركة</b> ${SHARE_IC}<small>في Safari أسفل الشاشة، وفي Chrome داخل شريط العنوان</small>`,`اختر <b>«إضافة إلى الشاشة الرئيسية»</b> (قد تحتاج إلى التمرير للأسفل)`,`اضغط <b>«إضافة»</b>، ثم افتح المصحف من أيقونته<small>إن لم يظهر الخيار، افتح الموقع في Safari</small>`],
  and:[`في متصفحك (Chrome أو Samsung Internet أو غيرهما) اضغط <b>القائمة</b> ${DOTS_IC} أو <b>≡</b>`,`اختر <b>«تثبيت التطبيق»</b> أو <b>«إضافة إلى الشاشة الرئيسية»</b><small>في Samsung Internet: «إضافة الصفحة إلى» ثم «الشاشة الرئيسية»</small>`,`أكّد، ثم افتح المصحف من أيقونته`],
  ios_h:"على iPhone", and_h:"على Android", go:"ثبّت الآن", ok:"حسنًا", done:"التطبيق مثبّت على هذا الجهاز ✓"},
 en:{dir:"ltr",tab:"English",t:"Install Mushaf Tadabbur on your phone",p:"Free, opens full screen without the browser bars, and works offline. Your reading and settings come with it.",
  ios:[`In your browser (Safari, Chrome or another) tap the <b>Share</b> button ${SHARE_IC}<small>At the bottom in Safari, in the address bar in Chrome</small>`,`Choose <b>“Add to Home Screen”</b> (you may need to scroll down)`,`Tap <b>“Add”</b>, then open the Mushaf from its icon<small>If the option is missing, open the site in Safari</small>`],
  and:[`In your browser (Chrome, Samsung Internet or another) tap the <b>menu</b> ${DOTS_IC} or <b>≡</b>`,`Choose <b>“Install app”</b> or <b>“Add to Home screen”</b><small>In Samsung Internet: “Add page to”, then “Home screen”</small>`,`Confirm, then open the Mushaf from its icon`],
  ios_h:"On iPhone", and_h:"On Android", go:"Install now", ok:"OK", done:"The app is installed on this device ✓"},
 fr:{dir:"ltr",tab:"Français",t:"Installez Mushaf Tadabbur sur votre téléphone",p:"Gratuite, elle s’ouvre en plein écran sans les barres du navigateur et fonctionne hors connexion. Votre lecture et vos réglages suivent.",
  ios:[`Dans votre navigateur (Safari, Chrome ou autre), touchez le bouton <b>Partager</b> ${SHARE_IC}<small>En bas dans Safari, dans la barre d’adresse dans Chrome</small>`,`Choisissez <b>« Sur l’écran d’accueil »</b> (faites défiler si besoin)`,`Touchez <b>« Ajouter »</b>, puis ouvrez le Mushaf depuis son icône<small>Si l’option n’apparaît pas, ouvrez le site dans Safari</small>`],
  and:[`Dans votre navigateur (Chrome, Samsung Internet ou autre), touchez le <b>menu</b> ${DOTS_IC} ou <b>≡</b>`,`Choisissez <b>« Installer l’application »</b> ou <b>« Ajouter à l’écran d’accueil »</b><small>Dans Samsung Internet : « Ajouter la page à », puis « Écran d’accueil »</small>`,`Confirmez, puis ouvrez le Mushaf depuis son icône`],
  ios_h:"Sur iPhone", and_h:"Sur Android", go:"Installer maintenant", ok:"D’accord", done:"L’application est installée sur cet appareil ✓"}};
function installHelp(){
  if(STANDALONE)carryData();
  const isAnd=/Android/i.test(navigator.userAgent);
  let lang=store.get("instlang","ar");if(!INST[lang])lang="ar";
  const box=document.createElement("div");box.className="instov";
  const draw=()=>{const L=INST[lang];
    const steps=(arr)=>`<ol>${arr.map(x=>`<li>${x}</li>`).join("")}</ol>`;
    const body=isInstalled()?`<p class="instdone">${L.done}</p>`:
      (installEvt?`<button class="btn gold instgo" type="button">${L.go}</button>`:"")+
      (isIOS?steps(L.ios):isAnd?steps(L.and):`<h4>${L.ios_h}</h4>${steps(L.ios)}<h4>${L.and_h}</h4>${steps(L.and)}`);
    box.innerHTML=`<div class="instbox" role="dialog" aria-label="${L.t}" dir="${L.dir}" lang="${lang}">
      <div class="seg sm insttabs" role="tablist">${Object.keys(INST).map(k=>`<button type="button" role="tab" data-l="${k}" aria-pressed="${k===lang}">${INST[k].tab}</button>`).join("")}</div>
      <div class="insthead"><img src="apple-touch-icon.png" alt=""><h3>${L.t}</h3></div><p>${L.p}</p>${body}
      <button class="btn instok" type="button">${L.ok}</button></div>`;
    box.querySelectorAll("[data-l]").forEach(b=>b.onclick=()=>{lang=b.dataset.l;store.set("instlang",lang);draw()});
    const g=box.querySelector(".instgo");if(g)g.onclick=()=>{installEvt.prompt();installEvt.userChoice.finally(()=>{installEvt=null;const c=$("#instCard");if(c)c.remove();close()})};
    box.querySelector(".instok").onclick=close};
  const close=()=>{box.remove();if(/^#mig=/.test(location.hash))history.replaceState(null,"",location.pathname)};
  draw();document.body.appendChild(box);box.onclick=e=>{if(e.target===box)close()};setTimeout(()=>{if(box.isConnected)close()},300000)}
function installCard(){
  if(!STANDALONE||isInstalled()||store.get("instno",0)||store.get("instnudges",0)>=3||Date.now()<store.get("instsnooze",0)||$("#instCard")||!(isIOS||installEvt))return;
  const w=document.querySelector("#view .wrap");if(!w)return;
  const c=document.createElement("section");c.className="card instcard";c.id="instCard";
  c.innerHTML=`<img class="instic" src="apple-touch-icon.png" alt=""><div><b>ثبّت التطبيق على هاتفك</b><span>مجاني، يفتح بملء الشاشة ويعمل دون إنترنت.</span></div><button class="btn" type="button" id="instGo">ثبّت</button><button class="instx" type="button" aria-label="إخفاء">×</button>`;
  w.prepend(c);$("#instGo").onclick=installHelp;/* «×»: hidden for 3 days; after 3 refusals it does not come back */
  c.querySelector(".instx").onclick=()=>{store.set("instsnooze",Date.now()+3*864e5);store.set("instnudges",store.get("instnudges",0)+1);c.remove()}}
{const _rh=renderHome;renderHome=function(){_rh.apply(this,arguments);installCard()};if(!current&&!curPage&&!/^#./.test(location.hash))installCard()}
/* a gentle notice a few seconds after opening, on any screen: «install the app»; «later» hides it for 3 days, twice «later» for good */
function installNudge(){
  if(!STANDALONE||isInstalled()||!(isIOS||installEvt)||$("#instNudge")||$(".instov"))return;
  const until=store.get("instsnooze",0),n=store.get("instnudges",0);if(n>=3||Date.now()<until)return;
  const b=document.createElement("div");b.className="instnudge";b.id="instNudge";b.setAttribute("role","dialog");b.setAttribute("aria-label","تثبيت التطبيق");
  b.innerHTML=`<img src="apple-touch-icon.png" alt=""><div><b>مصحف التدبر على هاتفك</b><span>ثبّته كتطبيق: مجاني، بملء الشاشة، ويعمل دون إنترنت</span></div><button class="btn gold" type="button">تثبيت</button><button class="instx" type="button" aria-label="لاحقًا">×</button>`;
  document.body.appendChild(b);requestAnimationFrame(()=>b.classList.add("in"));
  const close=()=>{b.classList.remove("in");setTimeout(()=>b.remove(),300)};
  b.querySelector(".btn").onclick=()=>{close();installHelp()};
  b.querySelector(".instx").onclick=()=>{store.set("instsnooze",Date.now()+3*864e5);store.set("instnudges",n+1);close()};
  setTimeout(()=>{if(b.isConnected)close()},20000)}
