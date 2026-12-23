'use strict';
const $=id=>document.getElementById(id);
const coffeeFields=['brand','coffee','roast','process','variety'];
const recipeFields=['dose','ratio','clicks','temperature'];
const accountScope=document.querySelector('meta[name="small-cup-account"]')?.content;
const canImportLegacy=document.querySelector('meta[name="small-cup-legacy"]')?.content==='true';
if(!/^[a-f0-9]{64}$/.test(accountScope||''))throw new Error('An authenticated account is required.');
const prefix='small-cup-v4:'+accountScope+':';
const keys={profile:prefix+'profile',journal:prefix+'journal',sync:prefix+'sync',legacy:prefix+'legacy-imported'};
let storageOK=true, journal=[], selected=new Set(), flavors=new Set(), elapsed=0, started=null, saveLock=false;
function read(key, fallback){try{const v=localStorage.getItem(key);return v?JSON.parse(v):fallback}catch{storageOK=false;return fallback}}
function write(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch{storageOK=false;return false}}
// The old site was owner-private. Only the verified original owner can migrate its unscoped cache.
if(canImportLegacy&&!read(keys.legacy,false)){
 const oldJournal=read('small-cup-journal-v2',[]);
 const oldProfile=read('small-cup-profile-v2',null);
 const oldScoped=read(keys.journal,[]);
 const merged=[...(Array.isArray(oldScoped)?oldScoped:[])];
 const ids=new Set(merged.map(e=>e.id));
 if(Array.isArray(oldJournal))for(const e of oldJournal)if(e&&e.id&&!ids.has(e.id)){merged.push(e);ids.add(e.id)}
 const profileOK=read(keys.profile,null)||!oldProfile||write(keys.profile,oldProfile);
 if(write(keys.journal,merged)&&profileOK)write(keys.legacy,true);
}
const existing=read(keys.journal,[]); journal=Array.isArray(existing)?existing:[];
const savedProfile=read(keys.profile,null);
const profile=savedProfile||{};
const storedSync=read(keys.sync,null);
const syncState={known:Array.isArray(storedSync?.known)?storedSync.known:[],pendingDeletes:Array.isArray(storedSync?.pendingDeletes)?storedSync.pendingDeletes:[],profileStamp:storedSync?storedSync.profileStamp??null:savedProfile?0:null};
let syncing=false,syncAgain=false,syncTimer=null;
function persistSync(){return write(keys.sync,syncState)}
function syncIndicator(message,state){$('syncStatus').textContent=message;$('syncStatus').parentElement.dataset.state=state;$('retrySync').hidden=state!=='error'}
function queueSync(delay=400){clearTimeout(syncTimer);syncTimer=setTimeout(syncNow,delay)}
async function api(path,options={}){
 const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options,headers:{accept:'application/json','x-small-cup-account':accountScope,...(options.headers||{})}});
 if(response.status===401||response.status===409){location.replace('/');throw new Error('Sign in again to sync')}
 if(!response.ok){let msg='Sync failed';try{msg=(await response.json()).error||msg}catch{}throw new Error(msg)}
 return response.json()
}
async function syncNow(){
 if(syncing){syncAgain=true;return}
 syncing=true;syncAgain=false;syncIndicator('Syncing your journal…','working');
 try{
  const known=new Set(syncState.known);
  const deletes=[...syncState.pendingDeletes];
  const deletedSet=new Set(deletes);
  const entries=journal.filter(e=>!known.has(e.id)&&!deletedSet.has(e.id));
  const profileStamp=syncState.profileStamp;
  const profilePayload=profileStamp!==null?read(keys.profile,null):null;
  const batches=Math.max(Math.ceil(entries.length/40),Math.ceil(deletes.length/40),profilePayload?1:0);
  for(let i=0;i<batches;i++){
   await api('/api/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({entries:entries.slice(i*40,(i+1)*40),deleted:deletes.slice(i*40,(i+1)*40),profile:i===0?profilePayload:null,profileUpdatedAt:profileStamp})});
  }
  const remote=await api('/api/state');
  if(!Array.isArray(remote.entries)||!Array.isArray(remote.deleted))throw new Error('Unexpected journal response');
  const ack=new Set([...remote.entries.map(e=>e.id),...remote.deleted]);
  const pendingDeletes=new Set(syncState.pendingDeletes);
  const localPending=journal.filter(e=>!ack.has(e.id)&&!known.has(e.id)&&!pendingDeletes.has(e.id));
  journal=[...remote.entries.filter(e=>!pendingDeletes.has(e.id)),...localPending].sort((a,b)=>b.date.localeCompare(a.date));
  // Save the journal before updating acknowledgements. A retry after interruption is safe because IDs are unique.
  if(!write(keys.journal,journal))throw new Error('Local cache could not be saved');
  syncState.known=[...ack];
  const tombstones=new Set(remote.deleted);
  syncState.pendingDeletes=syncState.pendingDeletes.filter(id=>!tombstones.has(id));
  if(syncState.profileStamp===profileStamp){
   if(remote.profile){
    for(const id of [...coffeeFields,...recipeFields])if(remote.profile[id]!==undefined)$(id).value=remote.profile[id];
    if(!write(keys.profile,remote.profile))throw new Error('Local profile could not be saved');
    renderBean();renderRecipe()
   }
   syncState.profileStamp=null
  }
  if(!persistSync())throw new Error('Local sync state could not be saved');
  selected=new Set([...selected].filter(id=>journal.some(e=>e.id===id)));
  renderJournal();
  const hasPending=journal.some(e=>!ack.has(e.id))||syncState.pendingDeletes.length||syncState.profileStamp!==null;
  if(hasPending)syncAgain=true;
  syncIndicator(hasPending?'Changes waiting to sync…':'Synced to your private journal',hasPending?'working':'ok');
 }catch(err){syncIndicator('Not synced · saved locally. '+(err.message==='Sign in required'?'Sign in to sync.':'Retry when connected.'),'error')}
 finally{syncing=false;if(syncAgain)queueSync(100)}
}

for(const id of [...coffeeFields,...recipeFields]) if(profile[id]!==undefined) $(id).value=profile[id];
function saveProfile(){const p={};for(const id of [...coffeeFields,...recipeFields])p[id]=$(id).value;if(write(keys.profile,p)){syncState.profileStamp=Math.max(Date.now(),(syncState.profileStamp??0)+1);persistSync();queueSync()}}
const fmtMillis=ms=>{const sec=Math.floor(ms/1000);return Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')};
const notation=n=>[Math.floor(n/100),Math.floor(n/10)%10,n%10].join('.');
const getElapsed=()=>elapsed+(started===null?0:Date.now()-started);
const n=id=>$(id).valueAsNumber;
function recipe(){
 const d=n('dose'),r=n('ratio'),k=n('clicks'),t=$('temperature').value.trim()?n('temperature'):null;
 if(![d,r,k].every(Number.isFinite)||recipeFields.some(id=>!$(id).validity.valid))return null;
 const water=Math.round(d*r);return {dose:d,ratio:r,clicks:k,temp:t,water,bloom:Math.round(d*40/15),middle:Math.round(water*140/225)}
}
function weight(id,value){const el=$(id);el.replaceChildren(document.createTextNode(value===null?'—':String(value)));if(value!==null){const sm=document.createElement('small');sm.textContent=' g';el.append(sm)}}
function renderRecipe(){
 const r=recipe();
 for(const b of document.querySelectorAll('[data-dose]')) b.setAttribute('aria-pressed',String(r!==null&&r.dose===Number(b.dataset.dose)&&r.ratio===15));
 for(const [id,v] of [['water',r?.water??null],['bloom',r?.bloom??null],['middle',r?.middle??null],['total',r?.water??null]])weight(id,v);
 $('dial').textContent=$('dialLarge').textContent=r?notation(r.clicks):'—';
 $('recipeError').hidden=!!r;$('recipeError').textContent=r?'':'Enter 10–30 g, ratio 12–20 in half steps, 1–200 clicks and optional 70–100°C.';
}
function renderBean(){const label=$('coffee').value.trim();$('beanBadge').textContent=label||'New bag'}
for(const id of coffeeFields) $(id).addEventListener('input',()=>{renderBean();saveProfile()});
for(const id of recipeFields) $(id).addEventListener('input',()=>{renderRecipe();saveProfile()});
for(const b of document.querySelectorAll('[data-dose]'))b.addEventListener('click',()=>{$('dose').value=b.dataset.dose;$('ratio').value=15;renderRecipe();saveProfile()});
function tick(){
 const ms=getElapsed();$('clock').textContent=fmtMillis(ms);
 $('progress').style.strokeDashoffset=String(559.2*(1-(ms%210000)/210000));
 $('phase').textContent=ms===0?'Start with the bloom':ms<45000?'Bloom':started===null?'Timer paused':'Continue your pours';
 $('timerStatus').textContent=started!==null?'BREWING':ms?'PAUSED':'READY';
}
$('toggle').addEventListener('click',()=>{if(started===null){started=Date.now();$('toggle').textContent='Pause brew'}else{elapsed=getElapsed();started=null;$('toggle').textContent='Resume brew'}tick()});
function resetTimer(){started=null;elapsed=0;$('toggle').textContent='Start brew';tick()}
$('reset').addEventListener('click',resetTimer);
for(const b of document.querySelectorAll('[data-flavor]')){b.setAttribute('aria-pressed','false');b.addEventListener('click',()=>{const f=b.dataset.flavor;if(flavors.has(f))flavors.delete(f);else flavors.add(f);b.setAttribute('aria-pressed',String(flavors.has(f)))})}
function showStatus(text, bad=false){$('saveStatus').textContent=text;$('saveStatus').style.color=bad?'#a24132':''}
function formCoffee(){return Object.fromEntries(coffeeFields.map(id=>[id,$(id).value.trim()]))}
function saveBrew(){
 if(saveLock)return;
 const c=formCoffee(),r=recipe();
 if(!c.brand||!c.coffee){showStatus('Add a roaster/brand and coffee name or origin first.',true);$(c.brand?'coffee':'brand').focus();return}
 if(!r){showStatus('Check your recipe values first.',true);$('dose').focus();return}
 let duration=Math.floor(getElapsed()/1000);const override=$('manualTime').value.trim();
 if(override){const m=/^(\d{1,3}):([0-5]\d)$/.exec(override);if(!m){showStatus('Enter brew time as minutes:seconds, e.g. 3:30.',true);$('manualTime').focus();return}duration=Number(m[1])*60+Number(m[2])}
 if(started!==null){elapsed=getElapsed();started=null;$('toggle').textContent='Resume brew';tick()}
 const entry={id:globalThis.crypto?.randomUUID?.()||String(Date.now())+'-'+Math.random().toString(36).slice(2),date:new Date().toISOString(),...c,...r,duration:duration||null,flavors:[...flavors],notes:$('taste').value.trim()};
 const next=[entry,...journal];
 if(!write(keys.journal,next)){showStatus('Your browser could not save this entry. Check local storage and try again.',true);return}
 journal=next;saveProfile();renderJournal();queueSync(0);showStatus('Saved to your journal. Cloud sync status is shown above.');saveLock=true;$('saveBrew').disabled=true;
 setTimeout(()=>{saveLock=false;$('saveBrew').disabled=false},1200);
}
$('saveBrew').addEventListener('click',saveBrew);
function element(tag,text,cls){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el}
const shortTime=s=>s==null?'Time not logged':fmtMillis(s*1000);
function brewMetrics(e){return [e.dose+' g / '+e.water+' g','1:'+e.ratio,notation(e.clicks),e.temp!=null?e.temp+'°C':null,e.duration!=null?shortTime(e.duration):null].filter(Boolean)}
function beanDetails(e){return [e.roast,e.process,e.variety].filter(Boolean).join(' · ')||'Roast / process not specified'}
function dateText(e){return new Date(e.date).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})}
function addButton(text,onClick,cls){const el=element('button',text,cls);el.type='button';el.addEventListener('click',onClick);return el}
function setCompare(id){
 if(selected.has(id))selected.delete(id);
 else if(selected.size<2)selected.add(id);
 else {selected.delete(selected.values().next().value);selected.add(id)}
 renderJournal()
}
function loadBrew(e){
 for(const id of coffeeFields)$(id).value=e[id]||'';
 for(const id of ['dose','ratio','clicks'])$(id).value=e[id];$('temperature').value=e.temp??'';
 $('taste').value='';$('manualTime').value='';flavors.clear();
 for(const b of document.querySelectorAll('[data-flavor]'))b.setAttribute('aria-pressed','false');
 resetTimer();renderRecipe();renderBean();saveProfile();showStatus('Recipe loaded for a new cup.');navigate('brew')
}
function deleteBrew(e){
 if(!window.confirm('Delete this brew from your journal?'))return;
 const next=journal.filter(x=>x.id!==e.id);const previous=[...syncState.pendingDeletes];syncState.pendingDeletes=[...new Set([...previous,e.id])];if(!persistSync()){syncState.pendingDeletes=previous;window.alert('Could not queue the deletion.');return}if(!write(keys.journal,next)){syncState.pendingDeletes=previous;persistSync();window.alert('Could not delete this entry.');return}
 journal=next;selected.delete(e.id);renderJournal();queueSync(0)
}
function renderJournal(){
 $('count').textContent=journal.length;
 const query=$('journalSearch').value.trim().toLowerCase();
 const visible=journal.filter(e=>[e.brand,e.coffee,e.variety,e.roast,e.process].join(' ').toLowerCase().includes(query));
 const list=$('journalList');list.replaceChildren();
 if(!visible.length){const empty=element('div',undefined,'empty');empty.append(element('h2',query?'No matching brews':'Your first cup awaits'),element('p',query?'Try another coffee or roaster.':'Log a brew to start building your coffee history.'));list.append(empty)}
 for(const e of visible){
  const card=element('article',undefined,'journal-card');const body=element('div');
  body.append(element('div',e.brand+' · '+dateText(e),'meta'),element('h3',e.coffee),element('p',beanDetails(e),'meta'));
  const metrics=element('div',undefined,'metrics');for(const m of brewMetrics(e))metrics.append(element('span',m));body.append(metrics);
  if(e.flavors?.length)body.append(element('p',e.flavors.join(' · '),'meta'));if(e.notes)body.append(element('p',e.notes,'tasting-note'));
  const buttons=element('div',undefined,'journal-actions');const compare=addButton(selected.has(e.id)?'Selected':'Compare',()=>setCompare(e.id));compare.setAttribute('aria-pressed',String(selected.has(e.id)));buttons.append(compare,addButton('Repeat',()=>loadBrew(e)),addButton('Delete',()=>deleteBrew(e),'delete'));card.append(body,buttons);list.append(card)
 }
 const compare=$('compareGrid');compare.replaceChildren();const picked=[...selected].map(id=>journal.find(e=>e.id===id)).filter(Boolean);
 $('comparison').hidden=picked.length===0;
 if(picked.length)for(let i=0;i<2;i++){const e=picked[i],cell=element('div',undefined,'compare-cell');cell.append(element('span','CUP '+['A','B'][i],'kicker'));if(e){cell.append(element('h3',e.coffee),element('p',e.brand+' · '+beanDetails(e)),element('p',brewMetrics(e).join(' · '),'metrics'),element('p','Pours '+e.bloom+' / '+e.middle+' / '+e.water+' g'),element('p',e.flavors?.join(' · ')||'No flavor tags'),element('p',e.notes||'No tasting notes'))}else cell.append(element('p','Select another brew below.'));compare.append(cell)}
 $('export').disabled=journal.length===0;
 for(const [id,prop] of [['brandOptions','brand'],['coffeeOptions','coffee']]){const dl=$(id);dl.replaceChildren();for(const v of new Set(journal.map(e=>e[prop]).filter(Boolean))){const opt=document.createElement('option');opt.value=v;dl.append(opt)}}
}
$('clearCompare').addEventListener('click',()=>{selected.clear();renderJournal()});
$('journalSearch').addEventListener('input',renderJournal);
function navigate(view){const brew=view!=='journal';$('brewView').hidden=!brew;$('journalView').hidden=brew;for(const [id,active] of [['navBrew',brew],['navJournal',!brew]]){if(active)$(id).setAttribute('aria-current','page');else $(id).removeAttribute('aria-current')}if(!brew)renderJournal();if(location.hash!==(brew?'#brew':'#journal'))history.replaceState(null,'',brew?'#brew':'#journal');window.scrollTo({top:0,behavior:'instant'})}
$('navBrew').addEventListener('click',()=>navigate('brew'));$('newBrew').addEventListener('click',()=>navigate('brew'));$('navJournal').addEventListener('click',()=>navigate('journal'));window.addEventListener('hashchange',()=>navigate(location.hash==='#journal'?'journal':'brew'));
$('export').addEventListener('click',()=>{
 const csvEscape=v=>{let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
 const fields=['date','brand','coffee','roast','process','variety','dose','water','ratio','clicks','dial','temp','duration','bloom','middle','flavors','notes'];
 const rows=[fields,...journal.map(e=>fields.map(k=>k==='dial'?notation(e.clicks):k==='flavors'?e.flavors?.join('; '):e[k]))];
 const data=rows.map(row=>row.map(csvEscape).join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='stagon-brew-journal.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
});
renderRecipe();renderBean();renderJournal();tick();navigate(location.hash==='#journal'?'journal':'brew');if(!storageOK)showStatus('Local storage is unavailable. Brew timing works, but journal saving may not.',true);setInterval(tick,250);
$('retrySync').addEventListener('click',()=>queueSync(0));window.addEventListener('online',()=>queueSync(0));window.addEventListener('focus',()=>queueSync(0));document.addEventListener('visibilitychange',()=>{if(!document.hidden)queueSync(0)});setInterval(()=>{if(!document.hidden)queueSync(0)},30000);queueSync(0);
