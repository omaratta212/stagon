import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Exercise the actual UI save handler with browser storage and timer stubs.
const source=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const start=source.indexOf('function showStatus('),end=source.indexOf("$('saveBrew').addEventListener('click',saveBrew)");
assert.ok(start>=0&&end>start);
function harness({storage=true,brand='Test Roaster',rating=''}={}){
 const nodes=new Map(),timers=[];
 const $=id=>{
  if(!nodes.has(id))nodes.set(id,{textContent:'',value:'',hidden:true,disabled:false,dataset:{},classList:{toggle(){}},focus(){},removeAttribute(name){if(name==='data-saved')delete this.dataset.saved}});
  return nodes.get(id)
 };
 $('brand').value=brand;$('coffee').value='Test Coffee';$('manualTime').value='3:30';$('cupRating').value=rating;
 const context={$,document:{querySelectorAll:()=>[]},
  coffeeFields:['brand','coffee'],recipe:()=>({dose:33,water:495}),
  elapsed:0,started:null,getElapsed:()=>0,flavors:new Set(),keys:{journal:'journal'},
  write:()=>storage,journal:[],saveProfile(){},renderJournal(){},queueSync(){},setTimeout:fn=>timers.push(fn),
  saveLock:false,lastSavedBrew:null,receiptState:null,recentAutoCollapse:true,
 };
 const api=runInNewContext(source.slice(source.indexOf('const scoreValue='),source.indexOf('const syncState='))+'\n'+source.slice(source.indexOf('function setCupRating('),source.indexOf("for(const b of document.querySelectorAll('[data-rating]'))b.addEventListener"))+'\n'+source.slice(start,end)+'\n({saveBrew,showReceiptSync,clearSaveReceipt})',context);
 return {$,context,timers,...api};
}
test('save receipt follows local persistence and accurately distinguishes pending, error, and confirmed sync',()=>{
 const h=harness();h.saveBrew();
 assert.equal(h.context.journal.length,1);
 assert.equal(h.$('saveReceipt').hidden,false);
 assert.equal(h.$('saveLabel').textContent,'Brew logged');
 assert.match(h.$('receiptDetails').textContent,/Test Coffee · 33 g \/ 495 g/);
 assert.match(h.$('receiptSync').textContent,/Saved on this device/);
 h.saveBrew();assert.equal(h.context.journal.length,1);
 h.showReceiptSync('error');assert.equal(h.$('retryReceiptSync').hidden,false);assert.match(h.$('receiptSync').textContent,/Cloud sync pending/);
 h.showReceiptSync('synced');assert.equal(h.$('retryReceiptSync').hidden,true);assert.match(h.$('receiptSync').textContent,/Synced to your private journal/);
 h.timers[0]();assert.equal(h.$('saveLabel').textContent,'Log another brew');assert.equal(h.$('saveReceipt').hidden,false);
 h.clearSaveReceipt();assert.equal(h.$('saveReceipt').hidden,true);assert.equal(h.$('saveLabel').textContent,'Log this brew');
});
test('neither storage failure nor missing required coffee fields produces a success receipt',()=>{
 for(const options of [{storage:false},{brand:''}]){
  const h=harness(options);h.saveBrew();
  assert.equal(h.context.journal.length,0);
  assert.equal(h.$('saveReceipt').hidden,true);
  assert.equal(h.$('saveLabel').textContent,'Log this brew');assert.notEqual(h.$('saveStatus').textContent,'');
 }
});

test('a zero score is saved explicitly, appears on receipt and resets for the next brew',()=>{
 const h=harness({rating:'0'});h.saveBrew();
 assert.equal(h.context.journal[0].rating,0);
 assert.match(h.$('receiptDetails').textContent,/0\/10/);
 assert.equal(h.$('cupRating').value,'');
 const unrated=harness();unrated.saveBrew();assert.equal(unrated.context.journal[0].rating,null);
});
test('highest-rated sorting preserves explicit zero above unrated and uses newest as tie breaker',()=>{
 const sort=runInNewContext(source.slice(source.indexOf('const scoreValue='),source.indexOf('const syncState='))+'\n'+source.slice(source.indexOf('function sortBrews('),source.indexOf('function renderJournal('))+'\nsortBrews');
 const cups=[{id:'unrated',date:'2026-12-25'},{id:'zero',rating:0,date:'2026-12-24'},{id:'older',rating:9,date:'2026-12-22'},{id:'best',rating:10,date:'2026-12-21'},{id:'newer',rating:9,date:'2026-12-23'}];
 assert.equal(sort(cups,'highest').map(e=>e.id).join(','),'best,newer,older,zero,unrated');
 assert.equal(sort(cups,'newest').map(e=>e.id).join(','),'unrated,zero,newer,older,best');
});
