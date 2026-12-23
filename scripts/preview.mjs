// Local development only; never deployed. The preview daemon owns the server.
import {createServer} from 'node:http';
import {database} from '../tests/d1-adapter.mjs';
import worker from '../dist/server/index.js';
const DB=database();
const args=process.argv.slice(2);const arg=name=>args.includes(name)?args[args.indexOf(name)+1]:undefined;const port=Number(arg('--port')||process.env.PORT||4173);const host=arg('--host')||'127.0.0.1';
createServer(async(req,res)=>{
 try {
  const origin='http://127.0.0.1:'+port,headers=new Headers(req.headers);
  if(!req.url.includes('anonymous=1')){headers.set('oai-authenticated-user-id','local-preview-owner');headers.set('oai-authenticated-user-email','preview@example.test');}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const body=['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(chunks);
  const response=await worker.fetch(new Request(origin+req.url,{method:req.method,headers,body}),{DB,LEGACY_OWNER_EMAIL:'preview@example.test'});
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch(e){console.error(e);res.writeHead(500);res.end('Preview error')}
}).listen(port,host,()=>console.log('Stagon local preview ready on '+port));
