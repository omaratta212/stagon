'use strict';
const $=id=>document.getElementById(id);
const coffeeFields=['brand','coffee','roast','process','variety'];
const recipeFields=['dose','ratio','clicks','temperature','pourCount','bloomWait','pourInterval'];
let currentPours=[],recentAutoCollapse=true;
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
const scoreValue=value=>Number.isInteger(value)&&value>=0&&value<=10?value:null;
const normalizeRating=value=>value===''?null:scoreValue(Number(value));
const syncState={pendingRatings:Array.isArray(storedSync?.pendingRatings)?storedSync.pendingRatings.filter(r=>r&&typeof r.id==='string'&&(r.rating===null||scoreValue(r.rating)!==null)):[],known:Array.isArray(storedSync?.known)?storedSync.known:[],pendingDeletes:Array.isArray(storedSync?.pendingDeletes)?storedSync.pendingDeletes:[],profileStamp:storedSync?storedSync.profileStamp??null:savedProfile?0:null};
function applyPendingRatings(entries){const pending=new Map(syncState.pendingRatings.map(r=>[r.id,r.rating]));return entries.map(e=>pending.has(e.id)?{...e,rating:pending.get(e.id)}:e)}
journal=applyPendingRatings(journal);
let syncing=false,syncAgain=false,syncTimer=null;
let lastSavedBrew=null,receiptState=null,lastRatingEdit=null;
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
 if(lastSavedBrew&&receiptState!=='synced')showReceiptSync('pending');
 try{
  const known=new Set(syncState.known);
  const deletes=[...syncState.pendingDeletes];
  const ratings=syncState.pendingRatings.filter(r=>!syncState.pendingDeletes.includes(r.id));
  const deletedSet=new Set(deletes);
  const entries=journal.filter(e=>!known.has(e.id)&&!deletedSet.has(e.id));
  const profileStamp=syncState.profileStamp;
  const profilePayload=profileStamp!==null?read(keys.profile,null):null;
  const batches=Math.max(Math.ceil(entries.length/40),Math.ceil(deletes.length/40),Math.ceil(ratings.length/40),profilePayload?1:0);
  for(let i=0;i<batches;i++){
   await api('/api/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({entries:entries.slice(i*40,(i+1)*40),deleted:deletes.slice(i*40,(i+1)*40),ratings:ratings.slice(i*40,(i+1)*40),profile:i===0?profilePayload:null,profileUpdatedAt:profileStamp})});
  }
  const remote=await api('/api/state');
  if(!Array.isArray(remote.entries)||!Array.isArray(remote.deleted))throw new Error('Unexpected journal response');
  const ack=new Set([...remote.entries.map(e=>e.id),...remote.deleted]);
  if(lastSavedBrew&&remote.entries.some(e=>e.id===lastSavedBrew.id))showReceiptSync('synced');
  else if(lastSavedBrew&&remote.deleted.includes(lastSavedBrew.id))clearSaveReceipt();
  const pendingDeletes=new Set(syncState.pendingDeletes);
  const localPending=journal.filter(e=>!ack.has(e.id)&&!known.has(e.id)&&!pendingDeletes.has(e.id));
  const remoteScores=new Map(remote.entries.map(e=>[e.id,scoreValue(e.rating)]));
  const tombstones=new Set(remote.deleted);
  syncState.pendingRatings=syncState.pendingRatings.filter(r=>!tombstones.has(r.id)&&!(remoteScores.has(r.id)&&remoteScores.get(r.id)===r.rating));
  if(lastRatingEdit&&remoteScores.has(lastRatingEdit.id)&&remoteScores.get(lastRatingEdit.id)===lastRatingEdit.rating){
   $('ratingJournalStatus').textContent=lastRatingEdit.rating===null?'Score cleared and synced.':'Score synced: '+lastRatingEdit.rating+'/10.';
   lastRatingEdit=null
  }
  journal=applyPendingRatings([...remote.entries.filter(e=>!pendingDeletes.has(e.id)),...localPending]).sort((a,b)=>b.date.localeCompare(a.date));
  // Save the journal before updating acknowledgements. A retry after interruption is safe because IDs are unique.
  if(!write(keys.journal,journal))throw new Error('Local cache could not be saved');
  syncState.known=[...ack];
  syncState.pendingDeletes=syncState.pendingDeletes.filter(id=>!tombstones.has(id));
  if(syncState.profileStamp===profileStamp){
   if(remote.profile){
    // Do not replace a partially typed field or retime a brew in progress during background sync.
    const editing=[...coffeeFields,...recipeFields,'dialInput'].includes(document.activeElement?.id)||started!==null;
    if(!editing){
      for(const id of [...coffeeFields,...recipeFields])if(remote.profile[id]!==undefined)$(id).value=remote.profile[id];
      syncDialFromClicks();renderBean();renderRecipe()
    }
    if(!write(keys.profile,remote.profile))throw new Error('Local profile could not be saved');
   }
   syncState.profileStamp=null
  }
  if(!persistSync())throw new Error('Local sync state could not be saved');
  selected=new Set([...selected].filter(id=>journal.some(e=>e.id===id)));
  renderJournal();
  const hasPending=journal.some(e=>!ack.has(e.id))||syncState.pendingDeletes.length||syncState.pendingRatings.length||syncState.profileStamp!==null;
  if(hasPending)syncAgain=true;
  syncIndicator(hasPending?'Changes waiting to sync…':'Synced to your private journal',hasPending?'working':'ok');
 }catch(err){syncIndicator('Not synced · saved locally. '+(err.message==='Sign in required'?'Sign in to sync.':'Retry when connected.'),'error');if(lastSavedBrew&&receiptState!=='synced')showReceiptSync('error')}
 finally{syncing=false;if(syncAgain)queueSync(100)}
}

for(const id of [...coffeeFields,...recipeFields]) if(profile[id]!==undefined) $(id).value=profile[id];
function saveProfile(){const p={...read(keys.profile,{})};for(const id of coffeeFields)p[id]=$(id).value;if(recipe())for(const id of recipeFields)p[id]=$(id).value;if(write(keys.profile,p)){syncState.profileStamp=Math.max(Date.now(),(syncState.profileStamp??0)+1);persistSync();queueSync()}}
const fmtMillis=ms=>{const sec=Math.floor(ms/1000);return Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')};
const notation=n=>Brewing.dialNotation(n)||'—';
const getElapsed=()=>elapsed+(started===null?0:Date.now()-started);
const n=id=>$(id).valueAsNumber;
function recipe(){
 const d=n('dose'),r=n('ratio'),k=n('clicks'),t=$('temperature').value.trim()?n('temperature'):null;
 const guide={pourCount:Number($('pourCount').value),bloomWait:n('bloomWait'),pourInterval:n('pourInterval')};
 if(![d,r,k].every(Number.isFinite)||recipeFields.some(id=>!$(id).validity.valid)||
    Brewing.parseDial($('dialInput').value)!==k||!Brewing.validNumber(k,1,200))return null;
 const plan=Brewing.makePlan(d,r,guide);
 if(!plan)return null;
 return {dose:d,ratio:r,clicks:k,temp:t,...guide,...plan}
}
function weight(id,value){const el=$(id);el.replaceChildren(document.createTextNode(value===null?'—':String(value)));if(value!==null){const sm=document.createElement('small');sm.textContent=' g';el.append(sm)}}
function syncDialFromClicks(){const v=Brewing.dialNotation(n('clicks'));$('dialInput').value=v;$('dialInput').setCustomValidity(v?'':'Enter a valid number of clicks.')}
function dialFromText(){const k=Brewing.parseDial($('dialInput').value);$('dialInput').setCustomValidity(k===null?'Use the format 0.9.0, from 0.0.1 to 2.0.0.':'');if(k!==null)$('clicks').value=k;renderRecipe();if(k!==null&&recipe())saveProfile()}
function changeClicks(delta){const k=Number.isInteger(n('clicks'))?n('clicks'):90;$('clicks').value=String(Math.max(1,Math.min(200,k+delta)));syncDialFromClicks();renderRecipe();saveProfile()}
function guideTime(sec){return fmtMillis(sec*1000)}
function renderPlan(r){
 currentPours=r?.pours||[];
 const list=$('pourList');list.replaceChildren();
 $('planSummary').textContent=r?(r.pourCount+' pours · includes bloom'):'Check recipe';
 if(!r){list.append(element('p','Enter a valid recipe to see a pour-by-pour plan.','dark-note'));return}
 for(let i=0;i<r.pours.length;i++){
  const p=r.pours[i],row=element('div',undefined,'pour scheduled-pour');row.dataset.pourIndex=i;
  const marker=element('span',String(i+1),'step-marker'),info=element('div');
  const label=i===0?'Bloom':i===r.pours.length-1?'Final pour':'Pour '+(i+1);
  info.append(element('b',label),element('small',guideTime(p.at)+' · add '+p.add+' g'));
  const total=element('strong',String(p.target));total.append(element('small',' g'));
  row.append(marker,info,total);list.append(row)
 }
}
function renderRecipe(){
 const r=recipe();
 for(const b of document.querySelectorAll('[data-dose]')) b.setAttribute('aria-pressed',String(r!==null&&Math.abs(r.dose-Number(b.dataset.dose))<.001));
 weight('water',r?.water??null);
 $('dial').textContent=$('dialLarge').textContent=r?notation(r.clicks):'—';
 const k=n('clicks');
 $('grindFiner').disabled=Number.isFinite(k)&&k<=1;
 $('grindCoarser').disabled=Number.isFinite(k)&&k>=200;
 $('grindHint').textContent=Brewing.parseDial($('dialInput').value)!==null?'− finer · + coarser · '+k+' clicks from zero':'Use 0.9.0 format (1–200 clicks).';
 $('pourInterval').disabled=Number($('pourCount').value)===2;
 $('recipeError').hidden=!!r;
 $('recipeError').textContent=r?'':'Check coffee (5–60 g, 0.1 g steps), ratio (12–20), grinder dial, temperature and pour timings.';
 $('toggle').disabled=!r&&started===null;
 renderPlan(r);tick()
}
function coffeeKey(c){return coffeeFields.map(id=>String(c[id]||'').trim().toLowerCase()).join('|')}
function selectRecent(c){
 for(const id of coffeeFields)$(id).value=c[id]||'';
 recentAutoCollapse=false;$('coffeeDetails').open=false;renderBean();saveProfile();
 $('beanBadge').textContent=$('coffee').value.trim()||'New bag'
}
function renderRecentCoffees(){
 const el=$('recentCoffeeList');el.replaceChildren();
 const seen=new Set();const current=coffeeKey(formCoffee());let count=0,matched=false;
 for(const coffee of journal){
  if(!coffee.brand||!coffee.coffee)continue;
  const key=coffeeKey(coffee);if(seen.has(key))continue;seen.add(key);
  const btn=element('button',undefined,'recent-coffee');btn.type='button';
  btn.setAttribute('aria-pressed',String(key===current));if(key===current)matched=true;
  btn.append(element('strong',coffee.coffee),element('span',[coffee.brand,coffee.roast,coffee.process].filter(Boolean).join(' · ')));
  btn.addEventListener('click',()=>selectRecent(coffee));el.append(btn);
  if(++count===5)break
 }
 $('recentCoffeeEmpty').hidden=count>0;
 el.hidden=count===0;
 if(matched&&recentAutoCollapse&&!coffeeFields.includes(document.activeElement?.id)){recentAutoCollapse=false;$('coffeeDetails').open=false;}
}
function renderBean(){const label=$('coffee').value.trim();$('beanBadge').textContent=label||'New bag';renderRecentCoffees()}
for(const id of coffeeFields) $(id).addEventListener('input',()=>{renderBean();saveProfile()});
for(const id of recipeFields) $(id).addEventListener('input',()=>{if(id==='clicks')syncDialFromClicks();if(id==='pourCount'&&Number($('pourCount').value)===2&&!Brewing.validNumber(n('pourInterval'),15,90,5))$('pourInterval').value=30;renderRecipe();if(recipe())saveProfile()});
$('dialInput').addEventListener('input',dialFromText);
$('grindFiner').addEventListener('click',()=>changeClicks(-1));
$('grindCoarser').addEventListener('click',()=>changeClicks(1));
$('coffeeDetails').querySelector('summary').addEventListener('click',()=>{recentAutoCollapse=false});
$('newCoffee').addEventListener('click',()=>{recentAutoCollapse=false;$('coffeeDetails').open=true;for(const id of coffeeFields)$(id).value='';renderBean();saveProfile();$('brand').focus()});
for(const b of document.querySelectorAll('[data-dose]'))b.addEventListener('click',()=>{$('dose').value=b.dataset.dose;renderRecipe();saveProfile()});
function tick(){
 const ms=getElapsed(),sec=Math.floor(ms/1000);$('clock').textContent=fmtMillis(ms);
 const finalAt=currentPours.at(-1)?.at??120;
 $('progress').style.strokeDashoffset=String(559.2*(1-Math.min(ms/((finalAt+90)*1000),1)));
 let active=0;
 for(let i=0;i<currentPours.length;i++)if(sec>=currentPours[i].at)active=i;
 for(const row of document.querySelectorAll('[data-pour-index]')) {
  const i=Number(row.dataset.pourIndex);
  row.classList.toggle('pour-past',ms>0&&i<active);
  row.classList.toggle('pour-active',i===active);
  row.classList.toggle('pour-next',i===active+1);
 }
 const next=currentPours[active+1],due=currentPours[active];
 let phase='Start with the bloom';
 if(!due)phase='Check your recipe';
 else if(started===null&&ms>0)phase='Timer paused';
 else if(started!==null){
  if(sec-due.at<=5)phase=(active===0?'Bloom':'Pour '+(active+1))+' now · '+due.add+' g';
  else if(next)phase='Next pour in '+guideTime(Math.max(0,next.at-sec));
  else phase='Final pour · let it drain'
 }
 $('phase').textContent=phase;
 $('timerStatus').textContent=started!==null?'BREWING':ms?'PAUSED':'READY';
}
$('toggle').addEventListener('click',()=>{if(started===null){if(!recipe())return;started=Date.now();$('toggle').textContent='Pause brew'}else{elapsed=getElapsed();started=null;$('toggle').textContent='Resume brew'}tick()});
function resetTimer(){started=null;elapsed=0;$('toggle').textContent='Start brew';tick()}
$('reset').addEventListener('click',resetTimer);
for(const b of document.querySelectorAll('[data-flavor]')){b.setAttribute('aria-pressed','false');b.addEventListener('click',()=>{const f=b.dataset.flavor;if(flavors.has(f))flavors.delete(f);else flavors.add(f);b.setAttribute('aria-pressed',String(flavors.has(f)))})}
function setCupRating(value){
 const score=scoreValue(value);$('cupRating').value=score===null?'':String(score);
 $('ratingSummary').textContent=score===null?'Not rated yet':score+' / 10';
 $('clearRating').hidden=score===null;
 for(const b of document.querySelectorAll('[data-rating]'))b.setAttribute('aria-pressed',String(score!==null&&Number(b.dataset.rating)===score));
}
for(const b of document.querySelectorAll('[data-rating]'))b.addEventListener('click',()=>setCupRating(Number(b.dataset.rating)));
$('clearRating').addEventListener('click',()=>setCupRating(null));
function showStatus(text, bad=false){$('saveStatus').textContent=text;$('saveStatus').classList.toggle('error',bad)}
function showReceiptSync(state){
 if(!lastSavedBrew||receiptState===state)return;
 receiptState=state;
 $('saveReceipt').dataset.sync=state;
 const message=state==='synced'?'Synced to your private journal.':state==='error'?'Saved on this device. Cloud sync pending; retry when connected.':'Saved on this device. Syncing to your journal…';
 $('receiptSync').textContent=message;
 $('retryReceiptSync').hidden=state!=='error';
 $('saveAnnouncement').textContent='Brew logged successfully. '+message;
}
function clearSaveReceipt(){
 lastSavedBrew=null;receiptState=null;$('saveReceipt').hidden=true;
 $('saveBrew').removeAttribute('data-saved');$('saveLabel').textContent='Log this brew';$('saveSymbol').textContent='+';
 $('saveAnnouncement').textContent='';
}
function displaySaveReceipt(entry){
 lastSavedBrew=entry;receiptState=null;
 $('receiptDetails').textContent=entry.coffee+' · '+entry.dose+' g / '+entry.water+' g'+(scoreValue(entry.rating)===null?'':' · '+entry.rating+'/10');
 $('saveReceipt').hidden=false;
 $('saveBrew').dataset.saved='true';$('saveLabel').textContent='Brew logged';$('saveSymbol').textContent='✓';
 showStatus('');showReceiptSync('pending');
}
function formCoffee(){return Object.fromEntries(coffeeFields.map(id=>[id,$(id).value.trim()]))}
function saveBrew(){
 if(saveLock)return;
 clearSaveReceipt();
 const c=formCoffee(),r=recipe();
 if(!c.brand||!c.coffee){$('coffeeDetails').open=true;recentAutoCollapse=false;showStatus('Add a roaster/brand and coffee name or origin first.',true);$(c.brand?'coffee':'brand').focus();return}
 if(!r){showStatus('Check your recipe values first.',true);$('dose').focus();return}
 let duration=Math.floor(getElapsed()/1000);const override=$('manualTime').value.trim();
 if(override){const m=/^(\d{1,3}):([0-5]\d)$/.exec(override);if(!m){showStatus('Enter brew time as minutes:seconds, e.g. 3:30.',true);$('manualTime').focus();return}duration=Number(m[1])*60+Number(m[2])}
 if(started!==null){elapsed=getElapsed();started=null;$('toggle').textContent='Resume brew';tick()}
 const entry={id:globalThis.crypto?.randomUUID?.()||String(Date.now())+'-'+Math.random().toString(36).slice(2),date:new Date().toISOString(),...c,...r,duration:duration||null,rating:normalizeRating($('cupRating').value),flavors:[...flavors],notes:$('taste').value.trim()};
 const next=[entry,...journal];
 if(!write(keys.journal,next)){showStatus('Your browser could not save this entry. Check local storage and try again.',true);return}
 journal=next;saveLock=true;$('saveBrew').disabled=true;
 displaySaveReceipt(entry);setCupRating(null);saveProfile();renderJournal();queueSync(0);
 setTimeout(()=>{saveLock=false;$('saveBrew').disabled=false;if(lastSavedBrew?.id===entry.id){$('saveBrew').removeAttribute('data-saved');$('saveLabel').textContent='Log another brew';$('saveSymbol').textContent='+'}},1800);
}
$('saveBrew').addEventListener('click',saveBrew);
$('viewSavedBrew').addEventListener('click',()=>{$('journalSearch').value='';$('journalSort').value='newest';navigate('journal')});
$('retryReceiptSync').addEventListener('click',()=>queueSync(0));
// Clear the receipt when intentionally preparing a different brew, but never on background sync.
$('brewView').addEventListener('input',event=>{if(event.target.matches('input,select,textarea'))clearSaveReceipt()});
$('brewView').addEventListener('click',event=>{if(event.target.closest('[data-dose],[data-flavor],[data-rating],.recent-coffee,#clearRating,#newCoffee,#grindFiner,#grindCoarser,#toggle,#reset'))clearSaveReceipt()});
function element(tag,text,cls){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el}
const shortTime=s=>s==null?'Time not logged':fmtMillis(s*1000);
function brewMetrics(e){return [e.dose+' g / '+e.water+' g','1:'+e.ratio,notation(e.clicks),e.temp!=null?e.temp+'°C':null,e.duration!=null?shortTime(e.duration):null].filter(Boolean)}
function pourDescription(e){return Array.isArray(e.pours)&&e.pours.length?e.pours.map(p=>guideTime(p.at)+' · '+p.target+' g').join(' / '):'Pours '+e.bloom+' / '+e.middle+' / '+e.water+' g'}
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
 const plan=Brewing.planValid(e)?e:Brewing.DEFAULT_PLAN;for(const id of ['pourCount','bloomWait','pourInterval'])$(id).value=plan[id];syncDialFromClicks();
 $('taste').value='';$('manualTime').value='';setCupRating(null);flavors.clear();
 for(const b of document.querySelectorAll('[data-flavor]'))b.setAttribute('aria-pressed','false');
 clearSaveReceipt();resetTimer();renderRecipe();renderBean();saveProfile();showStatus('Recipe loaded for a new cup.');navigate('brew')
}
function deleteBrew(e){
 if(!window.confirm('Delete this brew from your journal?'))return;
 const next=journal.filter(x=>x.id!==e.id);const previous=[...syncState.pendingDeletes];syncState.pendingDeletes=[...new Set([...previous,e.id])];if(!persistSync()){syncState.pendingDeletes=previous;window.alert('Could not queue the deletion.');return}if(!write(keys.journal,next)){syncState.pendingDeletes=previous;persistSync();window.alert('Could not delete this entry.');return}
 journal=next;if(lastRatingEdit?.id===e.id){lastRatingEdit=null;$('ratingJournalStatus').textContent=''}if(lastSavedBrew?.id===e.id)clearSaveReceipt();selected.delete(e.id);renderJournal();queueSync(0)
}
function updateRating(id,rating){
 const e=journal.find(e=>e.id===id);if(!e)return;
 const prior=syncState.pendingRatings;
 syncState.pendingRatings=[...prior.filter(r=>r.id!==id),{id,rating}];
 if(!persistSync()){syncState.pendingRatings=prior;$('ratingJournalStatus').textContent='Could not save the score. Please try again.';renderJournal();return}
 journal=journal.map(e=>e.id===id?{...e,rating}:e);
 if(lastSavedBrew?.id===id)clearSaveReceipt();
 lastRatingEdit={id,rating};
 $('ratingJournalStatus').textContent=rating===null?'Score cleared.':'Score saved on this device: '+rating+'/10.';
 renderJournal();queueSync(0)
}
function ratingSelect(e){
 const label=element('label',undefined,'journal-rating');
 label.append(element('span','Cup score'));
 const select=element('select');select.setAttribute('aria-label','Cup score for '+e.coffee+' brewed '+dateText(e));
 const empty=element('option','Not rated');empty.value='';select.append(empty);
 for(let i=0;i<=10;i++){const option=element('option',i+' / 10');option.value=String(i);select.append(option)}
 const rating=scoreValue(e.rating);select.value=rating===null?'':String(rating);
 label.dataset.rated=String(rating!==null);
 select.addEventListener('change',()=>updateRating(e.id,normalizeRating(select.value)));label.append(select);return label
}
function sortBrews(entries,order){
 return [...entries].sort((a,b)=>order==='highest'?((scoreValue(b.rating)??-1)-(scoreValue(a.rating)??-1)||b.date.localeCompare(a.date)):b.date.localeCompare(a.date))
}
function renderJournal(){
 renderRecentCoffees();
 $('count').textContent=journal.length;
 const query=$('journalSearch').value.trim().toLowerCase();
 const visible=sortBrews(journal.filter(e=>[e.brand,e.coffee,e.variety,e.roast,e.process].join(' ').toLowerCase().includes(query)),$('journalSort').value);
 const list=$('journalList');list.replaceChildren();
 if(!visible.length){const empty=element('div',undefined,'empty');empty.append(element('h2',query?'No matching brews':'Your first cup awaits'),element('p',query?'Try another coffee or roaster.':'Log a brew to start building your coffee history.'));list.append(empty)}
 for(const e of visible){
  const card=element('article',undefined,'journal-card');const body=element('div');
  body.append(element('div',e.brand+' · '+dateText(e),'meta'),element('h3',e.coffee),element('p',beanDetails(e),'meta'));
  const metrics=element('div',undefined,'metrics');for(const m of brewMetrics(e))metrics.append(element('span',m));body.append(metrics);
  if(Array.isArray(e.pours)&&e.pours.length)body.append(element('p',e.pourCount+' planned pours · '+e.bloomWait+'s bloom'+(e.pourCount>2?' · '+e.pourInterval+'s apart':''),'meta'));
  if(e.flavors?.length)body.append(element('p',e.flavors.join(' · '),'meta'));if(e.notes)body.append(element('p',e.notes,'tasting-note'));
  const buttons=element('div',undefined,'journal-actions');const compare=addButton(selected.has(e.id)?'Selected':'Compare',()=>setCompare(e.id));compare.setAttribute('aria-pressed',String(selected.has(e.id)));buttons.append(compare,addButton('Repeat',()=>loadBrew(e)),addButton('Delete',()=>deleteBrew(e),'delete'));const side=element('div',undefined,'journal-side');side.append(ratingSelect(e),buttons);card.append(body,side);list.append(card)
 }
 const compare=$('compareGrid');compare.replaceChildren();const picked=[...selected].map(id=>journal.find(e=>e.id===id)).filter(Boolean);
 $('comparison').hidden=picked.length===0;
 if(picked.length)for(let i=0;i<2;i++){const e=picked[i],cell=element('div',undefined,'compare-cell');cell.append(element('span','CUP '+['A','B'][i],'kicker'));if(e){cell.append(element('h3',e.coffee),element('p',scoreValue(e.rating)===null?'Cup score · Not rated':'Cup score · '+e.rating+' / 10','compare-rating'),element('p',e.brand+' · '+beanDetails(e)),element('p',brewMetrics(e).join(' · '),'metrics'),element('p',pourDescription(e)),element('p',e.flavors?.join(' · ')||'No flavor tags'),element('p',e.notes||'No tasting notes'))}else cell.append(element('p','Select another brew below.'));compare.append(cell)}
 $('export').disabled=journal.length===0;
 for(const [id,prop] of [['brandOptions','brand'],['coffeeOptions','coffee']]){const dl=$(id);dl.replaceChildren();for(const v of new Set(journal.map(e=>e[prop]).filter(Boolean))){const opt=document.createElement('option');opt.value=v;dl.append(opt)}}
}
$('clearCompare').addEventListener('click',()=>{selected.clear();renderJournal()});
$('journalSearch').addEventListener('input',renderJournal);$('journalSort').addEventListener('change',renderJournal);
function navigate(view){const brew=view!=='journal';$('brewView').hidden=!brew;$('journalView').hidden=brew;for(const [id,active] of [['navBrew',brew],['navJournal',!brew]]){if(active)$(id).setAttribute('aria-current','page');else $(id).removeAttribute('aria-current')}if(!brew)renderJournal();if(location.hash!==(brew?'#brew':'#journal'))history.replaceState(null,'',brew?'#brew':'#journal');window.scrollTo({top:0,behavior:'instant'})}
$('navBrew').addEventListener('click',()=>navigate('brew'));$('newBrew').addEventListener('click',()=>{clearSaveReceipt();setCupRating(null);navigate('brew')});$('navJournal').addEventListener('click',()=>navigate('journal'));window.addEventListener('hashchange',()=>navigate(location.hash==='#journal'?'journal':'brew'));
$('export').addEventListener('click',()=>{
 const csvEscape=v=>{let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
 const fields=['date','brand','coffee','roast','process','variety','dose','water','ratio','clicks','dial','temp','duration','bloom','middle','pourCount','bloomWait','pourInterval','pours','rating','flavors','notes'];
 const rows=[fields,...journal.map(e=>fields.map(k=>k==='dial'?notation(e.clicks):k==='flavors'?e.flavors?.join('; '):k==='pours'?e.pours?.map(p=>guideTime(p.at)+' '+p.target+'g').join('; '):e[k]))];
 const data=rows.map(row=>row.map(csvEscape).join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='stagon-brew-journal.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
});
syncDialFromClicks();renderRecipe();renderBean();renderJournal();tick();navigate(location.hash==='#journal'?'journal':'brew');if(!storageOK)showStatus('Local storage is unavailable. Brew timing works, but journal saving may not.',true);setInterval(tick,250);
$('retrySync').addEventListener('click',()=>queueSync(0));window.addEventListener('online',()=>queueSync(0));window.addEventListener('focus',()=>queueSync(0));document.addEventListener('visibilitychange',()=>{if(!document.hidden)queueSync(0)});setInterval(()=>{if(!document.hidden)queueSync(0)},30000);queueSync(0);
