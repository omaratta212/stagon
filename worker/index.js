const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
const permittedFlavors=['Fruity','Sweet','Balanced','Bitter','Sour','Flat'];
const permittedRoasts=['','Light','Medium-light','Medium','Medium-dark','Dark'];
const permittedProcesses=['','Washed','Natural','Honey','Anaerobic','Other'];
const text=(value,max)=>typeof value==='string'&&value.length<=max;
const idValid=id=>typeof id==='string'&&/^[\w-]{1,100}$/.test(id);
function number(value,min,max,step=1){return Number.isFinite(value)&&value>=min&&value<=max&&Math.abs(value/step-Math.round(value/step))<1e-8}
const validRating=value=>value===null||number(value,0,10);
function validatedEntry(e){
 if(!e||!idValid(e.id)||!text(e.date,32)||!Number.isFinite(Date.parse(e.date))||
 !text(e.brand,80)||!e.brand.trim()||!text(e.coffee,100)||!e.coffee.trim()||
 !text(e.variety,80)||!permittedRoasts.includes(e.roast)||!permittedProcesses.includes(e.process)||
 !Brewing.validNumber(e.dose,5,60,.1)||!number(e.ratio,12,20,.5)||!number(e.clicks,1,200)||
 (e.temp!==null&&!number(e.temp,70,100))||
 (e.duration!==null&&!number(e.duration,0,86400))||
 (e.rating!==undefined&&!validRating(e.rating))||
 !Array.isArray(e.flavors)||e.flavors.length>6||!e.flavors.every(f=>permittedFlavors.includes(f))||!text(e.notes,1000))return null;
 const hasPlan=['pourCount','bloomWait','pourInterval'].some(k=>e[k]!==undefined);
 if(hasPlan&&!Brewing.planValid(e))return null;
 const guide=hasPlan?{pourCount:e.pourCount,bloomWait:e.bloomWait,pourInterval:e.pourInterval}:Brewing.DEFAULT_PLAN;
 const plan=Brewing.makePlan(e.dose,e.ratio,guide);
 if(!plan)return null;
 return {id:e.id,date:new Date(e.date).toISOString(),brand:e.brand,coffee:e.coffee,roast:e.roast,process:e.process,variety:e.variety,dose:e.dose,ratio:e.ratio,clicks:e.clicks,temp:e.temp,water:plan.water,bloom:plan.bloom,middle:plan.middle,...(hasPlan?{...guide,pours:plan.pours}:{}),duration:e.duration,rating:e.rating??null,flavors:[...new Set(e.flavors)],notes:e.notes};
}
function validatedProfile(p){
 if(!p||typeof p!=='object')return null;
 const out={};
 for(const [key,max] of [['brand',80],['coffee',100],['roast',32],['process',32],['variety',80],['dose',16],['ratio',16],['clicks',16],['temperature',16],['pourCount',8],['bloomWait',8],['pourInterval',8]]){
  if(p[key]===undefined)continue;
  if(!text(p[key],max))return null;
  out[key]=p[key]
 }
 if(out.roast!==undefined&&!permittedRoasts.includes(out.roast))return null;
 if(out.process!==undefined&&!permittedProcesses.includes(out.process))return null;
 return out;
}
async function state(db,user){
 const [result,profile]=await Promise.all([db.prepare('SELECT id,payload,deleted FROM brews WHERE user_id=? ORDER BY created_at DESC,id DESC').bind(user).all(),db.prepare('SELECT payload,updated_at FROM profiles WHERE user_id=?').bind(user).first()]);
 return json({entries:result.results.filter(r=>!r.deleted).map(r=>JSON.parse(r.payload)),deleted:result.results.filter(r=>r.deleted).map(r=>r.id),profile:profile?JSON.parse(profile.payload):null,profileUpdatedAt:profile?.updated_at??null});
}
async function apply(request,db,user){
 if(request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('sec-fetch-site')==='same-site')return json({error:'Cross-origin write rejected'},403);
 const origin=request.headers.get('origin');
 if(origin&&origin!==new URL(request.url).origin&&request.headers.get('sec-fetch-site')!=='same-origin')return json({error:'Origin rejected'},403);
 if(!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'Expected JSON'},415);
 const raw=await request.text();if(raw.length>300000)return json({error:'Request exceeds limit'},413);
 let body;try{body=JSON.parse(raw)}catch{return json({error:'Invalid JSON'},400)}
 if(!body||!Array.isArray(body.entries)||!Array.isArray(body.deleted)||body.entries.length>50||body.deleted.length>50)return json({error:'Invalid batch'},400);
 const entries=body.entries.map(validatedEntry);if(entries.some(e=>!e)||body.deleted.some(id=>!idValid(id)))return json({error:'Invalid brew record'},400);
 const ratings=body.ratings===undefined?[]:body.ratings;
 if(!Array.isArray(ratings)||ratings.length>50||ratings.some(r=>!r||!idValid(r.id)||!validRating(r.rating)))return json({error:'Invalid cup score'},400);
 const statements=[];
 for(const entry of entries)statements.push(db.prepare('INSERT OR IGNORE INTO brews(user_id,id,created_at,payload,deleted) VALUES(?,?,?,?,0)').bind(user,entry.id,entry.date,JSON.stringify(entry)));
 // Scores can be revised without altering immutable recipe data. No update can recreate a deleted log.
 for(const r of ratings)statements.push(db.prepare("UPDATE brews SET payload=json_set(payload,'$.rating',?) WHERE user_id=? AND id=? AND deleted=0").bind(r.rating,user,r.id));
 // A deletion is an immutable tombstone: late imports from another device cannot recreate a deleted brew.
 for(const id of new Set(body.deleted))statements.push(db.prepare('INSERT INTO brews(user_id,id,created_at,payload,deleted) VALUES(?,?,?,NULL,1) ON CONFLICT(user_id,id) DO UPDATE SET deleted=1,payload=NULL').bind(user,id,new Date().toISOString()));
 if(body.profile!==null&&body.profile!==undefined){
  const p=validatedProfile(body.profile);if(!p||!number(body.profileUpdatedAt,0,Date.now()+300000))return json({error:'Invalid coffee profile'},400);
  const updatedAt=Math.min(body.profileUpdatedAt,Date.now());
  statements.push(db.prepare('INSERT INTO profiles(user_id,payload,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at WHERE excluded.updated_at > profiles.updated_at').bind(user,JSON.stringify(p),updatedAt));
 }
 if(statements.length)await db.batch(statements);
 return json({ok:true});
}
async function identityScope(user){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(user));return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
}
function identity(request){const user=request.headers.get('oai-authenticated-user-id'),email=request.headers.get('oai-authenticated-user-email');return user&&email?{user,email}:null}
export default {async fetch(request,env){
 const url=new URL(request.url);const path=url.pathname;
 const origin=url.origin;
 if(path==='/robots.txt')return new Response('User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /signin-with-chatgpt\nDisallow: /signout-with-chatgpt\nDisallow: /callback\nSitemap: '+origin+'/sitemap.xml\n',{headers:{'content-type':'text/plain; charset=utf-8','cache-control':'public, max-age=3600'}});
 if(path==='/sitemap.xml')return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>'+origin+'/</loc></url></urlset>',{headers:{'content-type':'application/xml; charset=utf-8','cache-control':'public, max-age=3600'}});
 if(path.startsWith('/api/')){
  // This header is supplied by the authenticated Sites dispatch boundary; no client-side identity is accepted.
  const account=identity(request);
  if(!account)return json({error:'Sign in required'},401);
  const user=account.user;
  if(request.headers.get('x-small-cup-account')!==await identityScope(user))return json({error:'Account changed. Reopen the journal.'},409);
  if(!env.DB)return json({error:'Database unavailable'},503);
  try{
   if(path==='/api/state'&&request.method==='GET')return await state(env.DB,user);
   if(path==='/api/sync'&&request.method==='POST')return await apply(request,env.DB,user);
   return json({error:'Not found'},404)
  }catch(err){console.error('D1 request failed',err instanceof Error?err.message:String(err));return json({error:'Could not sync with the database'},503)}
 }
 if(request.method!=='GET'&&request.method!=='HEAD')return new Response('Method not allowed',{status:405});
 const isHome=path==='/'||path==='/index.html';
 if(isHome){
  const account=identity(request);
  let html=ASSETS['/_landing'][1].replaceAll('__SITE_ORIGIN__',origin);
  if(account){
   const scope=await identityScope(account.user);
   const legacy=Boolean(env.LEGACY_OWNER_EMAIL&&account.email.toLowerCase()===String(env.LEGACY_OWNER_EMAIL).toLowerCase());
   html=ASSETS['/'][1].replace('__ACCOUNT_SCOPE__',scope).replace('__LEGACY_ALLOWED__',legacy?'true':'false')
  }
  return new Response(request.method==='HEAD'?null:html,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'same-origin',...(account?{'x-robots-tag':'noindex, nofollow'}:{})}})
 }
 if(path==='/_landing')return new Response('Not found',{status:404});
 const asset=ASSETS[path];
 if(!asset)return new Response('Not found',{status:404});
 const content=asset[2]?Uint8Array.from(atob(asset[1]), c=>c.charCodeAt(0)):asset[1];
 return new Response(request.method==='HEAD'?null:content,{headers:{'content-type':asset[0],'cache-control':'public, max-age=300','x-content-type-options':'nosniff','referrer-policy':'same-origin'}});
}};
