import {mkdir,rm,readFile,writeFile,cp} from 'node:fs/promises';
const assets={};
for(const [path,mime,file] of [['/','text/html; charset=utf-8','index.html'],['/_landing','text/html; charset=utf-8','landing.html'],['/styles.css','text/css; charset=utf-8','styles.css'],['/app.js','text/javascript; charset=utf-8','app.js'],['/brewing.js','text/javascript; charset=utf-8','brewing.js'],['/theme.js','text/javascript; charset=utf-8','theme.js'],['/landing.js','text/javascript; charset=utf-8','landing.js'],['/favicon.svg','image/svg+xml','favicon.svg'],['/logo.svg','image/svg+xml','logo.svg'],['/manifest.webmanifest','application/manifest+json','manifest.webmanifest']]){
  assets[path]=[mime,await readFile('web/'+file,'utf8')];
}
for(const file of ['icon-192.png','icon-512.png','social.png']) assets['/'+file]=['image/png',(await readFile('web/'+file)).toString('base64'),true];
await rm('dist',{recursive:true,force:true});
await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js','const ASSETS = '+JSON.stringify(assets)+';\n'+(await readFile('web/brewing.js','utf8'))+'\n'+(await readFile('worker/index.js','utf8')));
await cp('.openai/hosting.json','dist/.openai/hosting.json');await cp('drizzle','dist/drizzle',{recursive:true});
console.log('Built Worker ESM and SQL migrations.');
