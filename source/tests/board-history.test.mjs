import test from 'node:test';
import assert from 'node:assert/strict';
import {historyPath,historyTransition} from '../src/board-history.mjs';

test('an early report continues from the current on-screen position',()=>{
 const history=Array.from({length:40},(_,i)=>i);
 const first=historyTransition(history,[...history.slice(1),41],true);
 const next=historyTransition(first.history,[...first.history.slice(1),42],true,first.offset/2);
 assert.equal(next.offset,first.offset*1.5);
 assert.deepEqual(next.points.slice(-3),[39,41,42]);
});

test('growing histories use the same pixel spacing as full histories',()=>{
 const transition=historyTransition([20],[20,30],true);
 assert(transition.offset>0);
 assert.equal(historyPath([20,30]).line.split(' L').at(-1),'110.00 28.20');
 assert(historyPath([20,30,40]).line.includes('107.23 28.20'));
});

test('returning to the tab or missing several samples snaps to current telemetry',()=>{
 const prior=[20,30];
 for(const [samples,continuous] of [[[20,30,40],false],[[30,40,50,60],true],[[4,5,6],true]]){
  const result=historyTransition(prior,samples,continuous,2);
  assert.equal(result.offset,0);
  assert.deepEqual(result.points,samples);
 }
});

import {timedHistoryPath} from '../src/board-history.mjs';
test('timed paths use report spacing and break both stroke and fill at outages',()=>{
 const timeline=[10000,13000,23000,26000,28000].map((at,i)=>({at,gap:i===4}));
 const path=timedHistoryPath([10,20,30,40,50],timeline,28000);
 assert.equal(path.line.split('M').length-1,3);
 assert.equal(path.fill.split(' Z').length-1,3);
 assert.match(path.line,/95.20 35.40 L98.00 31.80/);
 assert.match(path.line,/M112.00 21.00 l0 0/);
});
test('a shorter disk history lines up with the newest timestamps',()=>{
 const timeline=[10000,13000,16000].map(at=>({at}));
 assert.equal(timedHistoryPath([50,50],timeline,16000).line,'M109.20 21.00 L112.00 21.00');
});

import {alignChartTimeline,chartPlaybackDelayMs,chartWindowMs} from '../src/board-history.mjs';
test('faster delivery exposes a new point without shifting older points',()=>{
 const first=alignChartTimeline([{at:10000},{at:13000}],[],12000);
 const next=alignChartTimeline([{at:10000},{at:13000},{at:16000}],first,12700);
 assert.deepEqual(next.map(p=>p.displayAt),[-2000,1000,3300]);
 assert.match(timedHistoryPath([10,20,80],next,3300).line,/L112.00 10.20$/);
});
test('late reports retain their age and an outage still breaks the stroke',()=>{
 const points=alignChartTimeline([{at:16000},{at:19000},{at:29000}],[],12000);
 const d=timedHistoryPath([80,60,15],points,17500).line;
 assert.match(d,/M111.53 33.60 l0 0$/);
 assert.equal(d.split('M').length-1,2);
});

test('the next measured segment starts just after delivery and meets its successor at the edge',()=>{
 const points=[0,3000,6000].map(at=>({at,displayAt:at}));
 function rightEdgeValue(now){
  const d=timedHistoryPath([20,80,40],points,now-chartPlaybackDelayMs).line;
  const coords=[...d.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map(m=>[Number(m[1]),Number(m[2])]);
  for(let i=1;i<coords.length;i++){
   const [x,y]=coords[i-1],[endX,endY]=coords[i];
   if(x<=112&&endX>=112)return Math.round((39-y-(endY-y)*(112-x)/(endX-x))*100/36);
  }
 }
 assert.equal(chartWindowMs,120000);
 assert.equal(rightEdgeValue(3300),20);
 assert.equal(rightEdgeValue(4800),50);
 assert.equal(rightEdgeValue(6300),80);
 assert.equal(rightEdgeValue(7800),60);
});
