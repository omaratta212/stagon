import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {database} from './d1-adapter.mjs';
import worker from '../dist/server/index.js';
const now=new Date().toISOString();
const sample={id:'cup-1',date:now,brand:'QA Roaster',coffee:'Ethiopia Sidamo',variety:'Heirloom',roast:'Medium',process:'Washed',dose:12,ratio:15,clicks:85,temp:93,water:180,duration:210,flavors:['Fruity'],notes:'QA test'};
function harness(){
 const DB=database();const env={DB};
 async function call(path,user,body,extra={}){
   const headers={};if(user){headers['oai-authenticated-user-id']=user;headers['oai-authenticated-user-email']=user+'@example.test';headers['x-small-cup-account']=createHash('sha256').update(user).digest('hex')}Object.assign(headers,extra);
   if(body!==undefined)headers['content-type']='application/json';
   const r=await worker.fetch(new Request('https://small-cup.test'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)}),env);
   return {status:r.status,data:await r.json()}
 }
 return {call,DB};
}
test('D1 migration loads and API denies unauthenticated access',async()=>{const {call,DB}=harness();assert.equal((await call('/api/state',null)).status,401);assert.equal((await call('/api/sync',null,{entries:[sample],deleted:[]})).status,401);DB.close()});
test('import, cross-device fetch, deduplication, user isolation',async()=>{const {call,DB}=harness();const payload={entries:[sample],deleted:[],profile:{brand:sample.brand,coffee:sample.coffee,dose:'12'},profileUpdatedAt:0};assert.equal((await call('/api/sync','owner',payload)).status,200);assert.equal((await call('/api/sync','owner',payload)).status,200);const {data}=await call('/api/state','owner');assert.equal(data.entries.length,1);assert.equal(data.entries[0].brand,'QA Roaster');assert.equal(data.entries[0].water,180);assert.equal(data.entries[0].middle,112);assert.equal(data.entries[0].bloom,32);assert.equal(data.profile.coffee,sample.coffee);assert.deepEqual((await call('/api/state','other')).data.entries,[]);assert.equal((await call('/api/state','other')).data.profile,null);DB.close()});
test('tombstone blocks stale imports and deletion is scoped to user',async()=>{const {call,DB}=harness();await call('/api/sync','owner',{entries:[sample],deleted:[]});await call('/api/sync','other',{entries:[sample],deleted:[]});await call('/api/sync','owner',{entries:[],deleted:[sample.id]});await call('/api/sync','owner',{entries:[sample],deleted:[]});const {data}=await call('/api/state','owner');assert.deepEqual(data.entries,[]);assert.deepEqual(data.deleted,[sample.id]);assert.equal((await call('/api/state','other')).data.entries.length,1);DB.close()});
test('newer profile wins and legacy migration cannot overwrite',async()=>{const {call,DB}=harness();await call('/api/sync','owner',{entries:[],deleted:[],profile:{brand:'New bag'},profileUpdatedAt:Date.now()-100});await call('/api/sync','owner',{entries:[],deleted:[],profile:{brand:'Legacy'},profileUpdatedAt:0});assert.equal((await call('/api/state','owner')).data.profile.brand,'New bag');DB.close()});
test('validates payload and rejects cross-origin writes',async()=>{const {call,DB}=harness();assert.equal((await call('/api/sync','owner',{entries:[{...sample,dose:-1}],deleted:[]})).status,400);assert.equal((await call('/api/sync','owner',{entries:[sample],deleted:[]},{origin:'https://external.test','sec-fetch-site':'cross-site'})).status,403);assert.equal((await call('/api/state','owner')).data.entries.length,0);DB.close()});
test('serves existing app and separate static assets',async()=>{const r=await worker.fetch(new Request('https://small-cup.test/'),{});assert.equal(r.status,200);assert.match(await r.text(),/Get started with ChatGPT/);const js=await worker.fetch(new Request('https://small-cup.test/app.js'),{});assert.equal(js.status,200);assert.match(await js.text(),/\/api\/sync/)});

test('public landing and account-scoped app never expose legacy data to another user',async()=>{
 const env={LEGACY_OWNER_EMAIL:'owner@example.test'};
 const home='https://small-cup.test/';
 const owner=await worker.fetch(new Request(home,{headers:{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'}}),env);
 const other=await worker.fetch(new Request(home,{headers:{'oai-authenticated-user-id':'other','oai-authenticated-user-email':'other@example.test'}}),env);
 const ownerHtml=await owner.text(),otherHtml=await other.text();
 assert.match(ownerHtml,/small-cup-legacy" content="true"/);
 assert.match(otherHtml,/small-cup-legacy" content="false"/);
 assert.match(ownerHtml,new RegExp(createHash('sha256').update('owner').digest('hex')));
 assert.doesNotMatch(otherHtml,new RegExp(createHash('sha256').update('owner').digest('hex')));
 assert.equal(owner.headers.get('cache-control'),'private, no-store');
 assert.doesNotMatch(ownerHtml,/owner@example.test/);
});
test('old browser tab cannot write under another signed-in account',async()=>{
 const {call,DB}=harness();
 const result=await call('/api/sync','other',{entries:[sample],deleted:[]},{'x-small-cup-account':createHash('sha256').update('owner').digest('hex')});
 assert.equal(result.status,409);
 assert.equal((await call('/api/state','other')).data.entries.length,0);DB.close();
});

test('SEO for anonymous page; authenticated app cannot be indexed; PNG assets work',async()=>{
 const home='https://stagon.test/';const anon=await worker.fetch(new Request(home),{});const html=await anon.text();
 assert.match(html,/Stagon \| V60 Coffee Brew Journal/);assert.match(html,/rel="canonical" href="https:\/\/stagon.test\/"/);
 assert.match(html,/og:image" content="https:\/\/stagon.test\/social.png"/);assert.match(html,/application\/ld\+json/);assert.doesNotMatch(html,/__SITE_ORIGIN__/);
 const robots=await worker.fetch(new Request(home+'robots.txt'),{});assert.match(await robots.text(),/Disallow: \/api\//);
 const sitemap=await worker.fetch(new Request(home+'sitemap.xml'),{});assert.match(await sitemap.text(),/<loc>https:\/\/stagon.test\//);
 const asset=await worker.fetch(new Request(home+'social.png'),{});assert.equal(asset.headers.get('content-type'),'image/png');const png=new Uint8Array(await asset.arrayBuffer());assert.deepEqual([...png.slice(0,8)],[137,80,78,71,13,10,26,10]);
 const auth=await worker.fetch(new Request(home,{headers:{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'}}),{});assert.equal(auth.headers.get('x-robots-tag'),'noindex, nofollow');assert.match(await auth.text(),/name="robots" content="noindex, nofollow"/)
});

test('theme and interactive recipe preview are served in both routes',async()=>{
 const home='https://stagon.test/';const landing=await (await worker.fetch(new Request(home),{})).text();
 assert.match(landing,/data-theme-toggle/);assert.match(landing,/theme.js\?v=8/);assert.match(landing,/data-demo-dose="12"/);assert.match(landing,/landing.js\?v=8/);
 const account=await (await worker.fetch(new Request(home,{headers:{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'}}),{})).text();assert.match(account,/data-theme-toggle/);assert.doesNotMatch(account,/data-demo-dose/);
 for(const path of ['theme.js?v=8','landing.js?v=8']){const response=await worker.fetch(new Request(home+path),{});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/javascript/)}
});

test('33g recipes and customized four-pour guidance persist across devices',async()=>{
 const {call,DB}=harness();
 const brew={...sample,id:'large',dose:33,clicks:91,pourCount:4,bloomWait:45,pourInterval:30,pours:[{at:999,target:999,add:999}]};
 const profile={brand:brew.brand,coffee:brew.coffee,dose:'33',clicks:'91',pourCount:'4',bloomWait:'45',pourInterval:'30'};
 assert.equal((await call('/api/sync','owner',{entries:[brew],deleted:[],profile,profileUpdatedAt:Date.now()})).status,200);
 const {data}=await call('/api/state','owner');const e=data.entries[0];
 assert.equal(e.dose,33);assert.equal(e.water,495);assert.equal(e.clicks,91);assert.deepEqual(e.pours,[{at:0,target:88,add:88},{at:45,target:224,add:136},{at:75,target:359,add:135},{at:105,target:495,add:136}]);assert.equal(data.profile.pourCount,'4');
 assert.equal((await call('/api/state','other')).data.entries.length,0);DB.close()
});
test('legacy brews remain untimed and new doses, pour plans and intervals are validated',async()=>{
 const {call,DB}=harness();
 assert.equal((await call('/api/sync','owner',{entries:[sample,{...sample,id:'decimal',dose:33.5,pourCount:3,bloomWait:40,pourInterval:35}],deleted:[]})).status,200);
 const {data}=await call('/api/state','owner');const legacy=data.entries.find(e=>e.id===sample.id),decimal=data.entries.find(e=>e.id==='decimal');
 assert.equal(legacy.pours,undefined);assert.equal(legacy.bloom,32);assert.equal(legacy.middle,112);assert.equal(decimal.dose,33.5);assert.equal(decimal.water,503);assert.equal(decimal.pours.at(-1).at,75);
 for(const patch of [{dose:60.1},{dose:4.9},{dose:33.01},{pourCount:7,bloomWait:45,pourInterval:30},{pourCount:4,bloomWait:10,pourInterval:30},{pourCount:4,bloomWait:45,pourInterval:12}]){
  assert.equal((await call('/api/sync','owner',{entries:[{...sample,id:'invalid',...patch}],deleted:[]})).status,400)
 }
 DB.close()
});
test('authenticated app exposes recent coffees, larger presets, editable dial and pour controls',async()=>{
 const home='https://stagon.test/';const auth=await (await worker.fetch(new Request(home,{headers:{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'}}),{})).text();
 for(const name of ['recentCoffeeList','dialInput','grindFiner','grindCoarser','pourCount','bloomWait','pourInterval','pourList'])assert.ok(auth.includes('id="'+name+'"'));
 assert.match(auth,/data-dose="33"/);assert.match(auth,/max="60"/);
 const asset=await worker.fetch(new Request(home+'brewing.js?v=8'),{});assert.equal(asset.status,200);assert.match(await asset.text(),/parseDial/)
});

test('signed-in brew logger provides a live confirmation and journal shortcut',async()=>{
 const response=await worker.fetch(new Request('https://stagon.test/',{headers:{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'}}),{});
 const html=await response.text();
 for(const id of ['saveReceipt','saveLabel','receiptDetails','receiptSync','viewSavedBrew','retryReceiptSync','saveAnnouncement'])assert.ok(html.includes('id="'+id+'"'));
 assert.match(html,/id="saveReceipt"[^>]*hidden/);
 assert.match(html,/Brew logged successfully/);
 assert.match(html,/id="saveAnnouncement"[^>]*role="status"/);
});

test('optional 0–10 scores persist and can be edited for existing brews without changing recipes',async()=>{
 const {call,DB}=harness();
 assert.equal((await call('/api/sync','owner',{entries:[sample,{...sample,id:'zero',rating:0},{...sample,id:'ten',rating:10}],deleted:[]})).status,200);
 let {data}=await call('/api/state','owner');const byId=id=>data.entries.find(e=>e.id===id);
 assert.equal(byId('cup-1').rating,null);assert.equal(byId('zero').rating,0);assert.equal(byId('ten').rating,10);
 assert.equal((await call('/api/sync','owner',{entries:[],deleted:[],ratings:[{id:'cup-1',rating:9},{id:'zero',rating:null}]})).status,200);
 data=(await call('/api/state','owner')).data;assert.equal(byId('cup-1').rating,9);assert.equal(byId('cup-1').dose,12);assert.equal(byId('zero').rating,null);
 await call('/api/sync','owner',{entries:[sample],deleted:[]});data=(await call('/api/state','owner')).data;assert.equal(byId('cup-1').rating,9);
 await call('/api/sync','other',{entries:[],deleted:[],ratings:[{id:'cup-1',rating:2}]});data=(await call('/api/state','owner')).data;assert.equal(byId('cup-1').rating,9);assert.equal((await call('/api/state','other')).data.entries.length,0);
 await call('/api/sync','owner',{entries:[],deleted:['cup-1']});await call('/api/sync','owner',{entries:[],deleted:[],ratings:[{id:'cup-1',rating:10}]});assert.ok((await call('/api/state','owner')).data.deleted.includes('cup-1'));DB.close();
});
test('ratings reject invalid values and the authenticated app offers all eleven scores',async()=>{
 const {call,DB}=harness();
 for(const rating of [-1,11,1.5,'9',{},false]){
  assert.equal((await call('/api/sync','owner',{entries:[{...sample,rating}],deleted:[]})).status,400);
  assert.equal((await call('/api/sync','owner',{entries:[],deleted:[],ratings:[{id:sample.id,rating}]})).status,400);
 }
 const home='https://stagon.test/';const html=await (await worker.fetch(new Request(home,{headers:{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'}}),{})).text();
 for(let score=0;score<=10;score++)assert.ok(html.includes('data-rating="'+score+'"'));
 assert.match(html,/id="journalSort"/);assert.match(html,/Highest rated/);DB.close()
});
