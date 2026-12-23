import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
export function database(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../drizzle/0000_journal.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
 function prepare(sql){
  const stmt=db.prepare(sql);
  return {bind(...args){return {all:async()=>({results:stmt.all(...args)}),first:async()=>stmt.get(...args)??null,run:async()=>stmt.run(...args)}}}
 }
 return {prepare,async batch(statements){db.exec('BEGIN');try{const r=[];for(const s of statements)r.push(await s.run());db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}},close:()=>db.close()};
}
