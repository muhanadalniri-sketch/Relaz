// Simple local DB
const dbKey = 'hatem_run_db_v1';
const defaultDB = {
  goal:{distance_km:13.2, time_min:15},
  testDate:null,
  warmups:[
    'دوران الركبة 30 ثانية',
    'فتل الكاحل يمين/يسار 20 ثانية',
    'مشية مرتفعة الركبة 40 ثانية',
    'اندفاعات خفيفة 10x',
    'قفز خفيف 30 ثانية'
  ],
  sessions:[] // {id,dateISO,slot,warmupsDone:[],run:{distance_m,time_ms,splits:[{m,ms}]},notes}
};
let DB = loadDB();

function loadDB(){
  try{
    const raw = localStorage.getItem(dbKey);
    if(!raw) return structuredClone(defaultDB);
    const obj = JSON.parse(raw);
    // migrate
    if(!obj.sessions) obj.sessions = [];
    if(!obj.warmups) obj.warmups = structuredClone(defaultDB.warmups);
    if(!obj.goal) obj.goal = structuredClone(defaultDB.goal);
    return obj;
  }catch(e){
    console.error(e);
    return structuredClone(defaultDB);
  }
}
function saveDB(){ localStorage.setItem(dbKey, JSON.stringify(DB)); }

// Elements
const goalDistance = document.getElementById('goalDistance');
const goalTime = document.getElementById('goalTime');
const testDate = document.getElementById('testDate');
const progressBar = document.getElementById('progressBar');
const progressText = document.getElementById('progressText');
const saveGoal = document.getElementById('saveGoal');
const exportData = document.getElementById('exportData');
const importData = document.getElementById('importData');
const importFile = document.getElementById('importFile');

const warmupList = document.getElementById('warmupList');
const newWarmup = document.getElementById('newWarmup');
const addWarmup = document.getElementById('addWarmup');
const resetWarmup = document.getElementById('resetWarmup');

const startRun = document.getElementById('startRun');
const pauseRun = document.getElementById('pauseRun');
const stopRun = document.getElementById('stopRun');
const add250 = document.getElementById('add250');
const gpsToggle = document.getElementById('gpsToggle');

const distanceEl = document.getElementById('distance');
const elapsedEl = document.getElementById('elapsed');
const paceEl = document.getElementById('pace');
const splitsEl = document.getElementById('splits');

const planner = document.getElementById('planner');
const addPlan = document.getElementById('addPlan');
const clearPlans = document.getElementById('clearPlans');

const logBody = document.getElementById('logBody');

const slotBtns = Array.from(document.querySelectorAll('.slot-btn'));
let currentSlot = 'morning';
slotBtns.forEach(b=>b.addEventListener('click',()=>{
  currentSlot = b.dataset.slot;
  slotBtns.forEach(x=>x.classList.toggle('active', x===b));
}));
slotBtns[0].classList.add('active');

// Install prompt
let deferredPrompt;
const btnInstall = document.getElementById('btnInstall');
window.addEventListener('beforeinstallprompt', (e)=>{
  e.preventDefault();
  deferredPrompt = e;
  btnInstall.style.display = 'inline-flex';
});
btnInstall.addEventListener('click', async ()=>{
  if(deferredPrompt){
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    btnInstall.style.display='none';
  }
});

// Init UI
function init(){
  goalDistance.value = DB.goal.distance_km;
  goalTime.value = DB.goal.time_min;
  if(DB.testDate) testDate.value = DB.testDate;

  renderWarmups();
  renderPlanner();
  renderLog();
  updateProgress();
}
init();

saveGoal.addEventListener('click', ()=>{
  const dist = parseFloat(goalDistance.value)||defaultDB.goal.distance_km;
  const time = parseFloat(goalTime.value)||defaultDB.goal.time_min;
  DB.goal.distance_km = Math.max(0.1, dist);
  DB.goal.time_min = Math.max(1, time);
  DB.testDate = testDate.value || null;
  saveDB();
  updateProgress();
  alert('تم حفظ الهدف ✅');
});

exportData.addEventListener('click', ()=>{
  const blob = new Blob([JSON.stringify(DB,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'hatem-run-data.json';
  a.click();
  URL.revokeObjectURL(url);
});
importData.addEventListener('click', ()=> importFile.click());
importFile.addEventListener('change', ()=>{
  const file = importFile.files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = ()=>{
    try{
      const obj = JSON.parse(reader.result);
      DB = Object.assign(structuredClone(defaultDB), obj);
      saveDB();
      init();
      alert('تم الاستيراد ✅');
    }catch(e){ alert('الملف غير صالح'); }
  };
  reader.readAsText(file);
});

function renderWarmups(){
  warmupList.innerHTML = '';
  DB.warmups.forEach((w,idx)=>{
    const row = document.createElement('label');
    row.className='warmup-item';
    const cb = document.createElement('input');
    cb.type='checkbox';
    cb.addEventListener('change', ()=>{
      // mark for current day+slot
      const session = ensureTodaySession();
      const i = session.warmupsDone.indexOf(w);
      if(cb.checked && i===-1) session.warmupsDone.push(w);
      if(!cb.checked && i>-1) session.warmupsDone.splice(i,1);
      saveDB();
    });
    // if session has done
    const session = findTodaySession();
    if(session && session.warmupsDone.includes(w)) cb.checked = true;
    const span = document.createElement('span'); span.textContent = w;
    const del = document.createElement('button'); del.textContent='حذف'; del.className='ghost';
    del.addEventListener('click', ()=>{ DB.warmups.splice(idx,1); saveDB(); renderWarmups(); });
    row.appendChild(cb); row.appendChild(span); row.appendChild(del);
    warmupList.appendChild(row);
  });
}
addWarmup.addEventListener('click', ()=>{
  const t = newWarmup.value.trim();
  if(!t) return;
  DB.warmups.push(t);
  newWarmup.value='';
  saveDB(); renderWarmups();
});
resetWarmup.addEventListener('click', ()=>{
  DB.warmups = structuredClone(defaultDB.warmups);
  saveDB(); renderWarmups();
});

// Running logic
let timer=null, startMs=0, pausedMs=0, accumMs=0;
let distanceM=0;
let splits=[];
let gpsWatchId=null;
let lastGPS=null;

function formatTime(ms){
  const s = Math.floor(ms/1000);
  const mm = String(Math.floor(s/60)).padStart(2,'0');
  const ss = String(s%60).padStart(2,'0');
  return mm+':'+ss;
}
function updateReadouts(){
  distanceEl.textContent = Math.round(distanceM);
  const ms = accumMs + (timer? (Date.now()-startMs) : 0);
  elapsedEl.textContent = formatTime(ms);
  paceEl.textContent = distanceM>0 ? formatPace(ms, distanceM) : '—';
}
function formatPace(ms, meters){
  const min = ms/60000;
  const km = meters/1000;
  if(km<=0) return '—';
  const pace = min/km; // minutes per km
  const m = Math.floor(pace);
  const s = Math.round((pace - m)*60);
  return `${m}:${String(s).padStart(2,'0')}`;
}

function ensureTodaySession(){
  const dateISO = new Date().toISOString().slice(0,10);
  let s = DB.sessions.find(x=>x.dateISO===dateISO && x.slot===currentSlot);
  if(!s){
    s = {id:crypto.randomUUID(),dateISO,slot:currentSlot,warmupsDone:[],run:null,notes:''};
    DB.sessions.push(s); saveDB();
  }
  return s;
}
function findTodaySession(){
  const dateISO = new Date().toISOString().slice(0,10);
  return DB.sessions.find(x=>x.dateISO===dateISO && x.slot===currentSlot) || null;
}

startRun.addEventListener('click', ()=>{
  ensureTodaySession();
  if(!timer){
    startMs = Date.now();
    timer = setInterval(updateReadouts, 250);
    startRun.disabled=true;
    pauseRun.disabled=false;
    stopRun.disabled=false;
    if(gpsToggle.checked) startGPS();
  }
});
pauseRun.addEventListener('click', ()=>{
  if(timer){
    clearInterval(timer); timer=null;
    accumMs += Date.now()-startMs;
    updateReadouts();
    startRun.disabled=false;
    pauseRun.disabled=true;
    if(gpsWatchId) navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId=null;
  }
});
stopRun.addEventListener('click', ()=>{
  if(timer){ clearInterval(timer); accumMs += Date.now()-startMs; timer=null; }
  const run = {distance_m:Math.round(distanceM), time_ms:accumMs, splits:[...splits]};
  const s = ensureTodaySession();
  s.run = run;
  saveDB();
  // reset UI
  distanceM=0; accumMs=0; splits=[]; updateReadouts(); splitsEl.innerHTML='';
  startRun.disabled=false; pauseRun.disabled=true; stopRun.disabled=true;
  if(gpsWatchId) navigator.geolocation.clearWatch(gpsWatchId); gpsWatchId=null; lastGPS=null;
  renderLog(); updateProgress();
  alert('تم حفظ الجلسة ✅');
});

add250.addEventListener('click', ()=>{
  distanceM += 250;
  const ms = accumMs + (timer? (Date.now()-startMs) : 0);
  const item = {m:250, ms:ms};
  splits.push(item);
  const li = document.createElement('li');
  li.textContent = `+250م عند ${formatTime(ms)} — السرعة ${formatPace( ms - (splits.slice(-2)[0]?.ms ?? 0), 0.25*1000 )}`;
  splitsEl.appendChild(li);
  updateReadouts();
});

function startGPS(){
  if(!('geolocation' in navigator)){ alert('GPS غير مدعوم في المتصفح'); gpsToggle.checked=false; return; }
  gpsWatchId = navigator.geolocation.watchPosition(pos=>{
    const {latitude, longitude} = pos.coords;
    const now = {lat:latitude, lon:longitude, t:Date.now()};
    if(lastGPS){
      const d = haversine(lastGPS.lat,lastGPS.lon, now.lat, now.lon);
      if(d<0.5){ /* ignore tiny jitter */ } else {
        distanceM += d;
        // auto split every ~250m
        const lastSplitSum = splits.reduce((a,b)=>a+b.m,0);
        if(distanceM - lastSplitSum >= 250){
          const ms = accumMs + (timer? (Date.now()-startMs) : 0);
          splits.push({m:250, ms});
          const li = document.createElement('li');
          li.textContent = `+250م (GPS) عند ${formatTime(ms)}`;
          splitsEl.appendChild(li);
        }
        updateReadouts();
      }
    }
    lastGPS = now;
  }, err=>{
    console.log(err);
    alert('فشل تشغيل GPS: يرجى السماح للموقع بالوصول للموقع الجغرافي');
    gpsToggle.checked=false;
  }, {enableHighAccuracy:true, maximumAge:1000, timeout:10000});
}
function haversine(lat1,lon1,lat2,lon2){
  const toRad = x=>x*Math.PI/180;
  const R=6371000;
  const dLat=toRad(lat2-lat1), dLon=toRad(lon2-lon1);
  const a=Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return 2*R*Math.asin(Math.sqrt(a));
}

// Planner
function weekDays(startDate){
  const days=[];
  const d=new Date(startDate);
  const day=d.getDay(); // 0-6, Sunday=0
  const diff = (day===6?0: (day+1)); // we want Saturday as start? We'll start on Saturday=6 in Gulf, so shift
  d.setDate(d.getDate()-diff);
  for(let i=0;i<7;i++){
    const t=new Date(d); t.setDate(d.getDate()+i);
    days.push(t);
  }
  return days;
}
function renderPlanner(){
  planner.innerHTML='';
  const days = weekDays(new Date());
  days.forEach(date=>{
    const cell = document.createElement('div');
    cell.className='plan-cell';
    const h4 = document.createElement('h4');
    const iso = date.toISOString().slice(0,10);
    const label = date.toLocaleDateString('ar-OM',{weekday:'short', month:'short', day:'numeric'});
    h4.textContent = label;
    cell.appendChild(h4);
    const items = DB.sessions.filter(s=>s.dateISO===iso);
    if(items.length===0){
      const em = document.createElement('div');
      em.className='plan-item'; em.style.opacity=0.6;
      em.textContent='— لا شيء بعد —';
      cell.appendChild(em);
    } else {
      items.forEach(s=>{
        const div = document.createElement('div');
        div.className='plan-item';
        const status = s.run ? 'منجز' : 'مخطط';
        const dist = s.run ? `${s.run.distance_m}م` : '—';
        const time = s.run ? formatTime(s.run.time_ms) : '—';
        div.innerHTML = `<strong>${slotLabel(s.slot)}</strong> • <small>${status}</small><br> ${dist} • ${time}`;
        cell.appendChild(div);
      });
    }
    planner.appendChild(cell);
  });
}
function slotLabel(s){
  return s==='morning'?'الصباحية':s==='noon'?'الظهر':'المساء';
}
addPlan.addEventListener('click', ()=>{
  const d = prompt('اختر الفترة: صباحية/ظهر/مساء', 'صباحية');
  let slot='morning';
  if(d && d.includes('ظهر')) slot='noon';
  if(d && d.includes('مساء')) slot='evening';
  const when = prompt('التاريخ (YYYY-MM-DD)', new Date().toISOString().slice(0,10));
  if(!when) return;
  DB.sessions.push({id:crypto.randomUUID(), dateISO:when, slot, warmupsDone:[], run:null, notes:''});
  saveDB(); renderPlanner();
});
clearPlans.addEventListener('click', ()=>{
  if(confirm('مسح الخطة للأسبوع الحالي فقط؟')){
    const days = weekDays(new Date()).map(d=>d.toISOString().slice(0,10));
    DB.sessions = DB.sessions.filter(s=>!days.includes(s.dateISO) || s.run);
    saveDB(); renderPlanner();
  }
});

// Log
function renderLog(){
  logBody.innerHTML='';
  const sorted = [...DB.sessions].sort((a,b)=> (a.dateISO>b.dateISO? -1: a.dateISO<b.dateISO?1: (a.slot>b.slot?1:-1)));
  sorted.forEach(s=>{
    if(!s.run) return;
    const tr = document.createElement('tr');
    const pace = s.run.distance_m>0 ? formatPace(s.run.time_ms, s.run.distance_m) : '—';
    tr.innerHTML = `<td>${s.dateISO}</td><td>${slotLabel(s.slot)}</td><td>${s.run.distance_m}</td><td>${formatTime(s.run.time_ms)}</td><td>${pace}</td><td>${s.notes||''}</td>`;
    logBody.appendChild(tr);
  });
}

// Progress
function updateProgress(){
  // Find best distance within goal time window
  const T = DB.goal.time_min*60000;
  let best=0;
  DB.sessions.forEach(s=>{
    if(s.run && s.run.time_ms>0){
      // simple model: if total time <= T take total distance
      if(s.run.time_ms <= T){
        best = Math.max(best, s.run.distance_m);
      } else {
        // approximate distance in T by average pace
        const ratio = T / s.run.time_ms;
        best = Math.max(best, Math.round(s.run.distance_m * ratio));
      }
    }
  });
  const target = DB.goal.distance_km*1000;
  let pct = target>0 ? Math.min(100, Math.round(best/target*100)) : 0;
  progressBar.style.width = pct + '%';
  progressText.textContent = `جاهزية ${pct}%`;
}

// Service worker
if('serviceWorker' in navigator){
  window.addEventListener('load', ()=> navigator.serviceWorker.register('sw.js'));
}
