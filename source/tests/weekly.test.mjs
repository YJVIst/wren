import test from 'node:test';
import assert from 'node:assert/strict';
import {ranges,windowRows,summarize,segments} from '../src/weekly.mjs';

const base=500000*3600;
const data={asOf:base+1200,hours:Array.from({length:170},(_,i)=>({at:base-i*3600,cpu:[i,i+1,1]}))};

test('selecting a time window uses controller time, including the partial current hour',()=>{
 assert.deepEqual([...ranges.keys()],[12,24,72,120,168]);
 for(const hours of ranges.keys()){
  const rows=windowRows(data,hours);
  assert.equal(rows.length,hours);
  assert.equal(rows[0].at,base-(hours-1)*3600);
  assert.equal(rows.at(-1).at,base);
  assert.equal(summarize(rows,'cpu').peak,hours);
  assert.equal(summarize(rows,'cpu').mean,(hours-1)/2);
 }
});

test('average weights each valid report, zero is measured, missing fields are gaps',()=>{
 const rows=windowRows({asOf:base,hours:[
  {at:base-3*3600,cpu:[0,0,3]},{at:base-2*3600,memory:[10,20,5]},
  {at:base-3600,cpu:[60,80,1]},{at:base,cpu:[15,43,2]}
 ]},12);
 assert.deepEqual(summarize(rows,'cpu'),{mean:15,count:6,peak:80,hours:3,last:11});
 assert.deepEqual(segments(rows,'cpu'),[[8],[10,11]]);
 assert.deepEqual(segments(rows,'memory'),[[9]]);
 assert.deepEqual(segments(rows,'write'),[]);
 assert.deepEqual(summarize(rows,'write'),{mean:null,count:0,peak:null,hours:0,last:-1});
});

test('empty spans and reports outside the window do not fill the timeline',()=>{
 const rows=windowRows({asOf:base+30,hours:[{at:base+3600,cpu:[10,10,1]},{at:base-12*3600,cpu:[17,20,3]}]},12);
 assert.equal(summarize(rows,'cpu').hours,0);
 assert.deepEqual(segments(rows,'cpu'),[]);
});
