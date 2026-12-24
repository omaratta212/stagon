import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const brew=runInNewContext(readFileSync(new URL('../web/brewing.js',import.meta.url),'utf8')+'\nBrewing');
test('K-Ultra notation round-trips and rejects malformed input',()=>{
 for(const clicks of [1,85,90,91,99,100,101,199,200])assert.equal(brew.parseDial(brew.dialNotation(clicks)),clicks);
 assert.equal(brew.parseDial(' 0.9.0 '),90);for(const x of ['0.0.0','1.10.0','2.0.1','90','0.9.','abc'])assert.equal(brew.parseDial(x),null)
});
test('all supported pour counts preserve cumulative target and intervals',()=>{
 for(let count=2;count<=6;count++){
  const p=brew.makePlan(33,15,{pourCount:count,bloomWait:45,pourInterval:30});
  assert.equal(p.pours.length,count);assert.equal(p.water,495);assert.equal(p.pours[0].target,88);assert.equal(p.pours.at(-1).target,495);assert.equal(p.pours.reduce((sum,p)=>sum+p.add,0),495);
  for(let i=1;i<p.pours.length;i++){assert.ok(p.pours[i].target>p.pours[i-1].target);assert.equal(p.pours[i].at,45+(i-1)*30)}
 }
});
test('baseline 15g recipe maintains old cumulative amounts',()=>{
 const p=brew.makePlan(15,15);assert.equal(p.water,225);assert.equal(p.bloom,40);assert.equal(p.middle,140)
});
