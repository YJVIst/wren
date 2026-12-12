import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeBoard} from '../src/board-stream.mjs';
test('deltas preserve the rendered baseline and remove hidden rows',()=>{
 const a={public:{id:'a',cpu:5,unused:1},health:{hasLink:true}},b={public:{id:'b'}};
 const board={nodes:[a,b],site:{name:'one'},themeRevision:'x',preview:true};
 const result=mergeBoard(board,{order:['c','a'],put:[{public:{id:'c'}}],
  patch:[['a',[[['public','cpu'],null],[['public','unused']],[['public','cores'],2]]]],preview:false});
 assert.deepEqual(result.nodes.map(n=>n.public.id),['c','a']);
 assert.deepEqual(result.nodes[1].public,{id:'a',cpu:null,cores:2});
 assert.equal(a.public.cpu,5);assert.equal(a.public.unused,1);
 assert.equal(result.nodes[1].health,a.health);assert.equal(result.preview,false);
});
test('duplicates, array replacement, empty boards, and missing baselines',()=>{
 const a={id:'a',history:[4],name:'immutable'};
 const b=mergeBoard({nodes:[a],preview:false},{patch:[['a',[[['history'],[4,4]]]]]});
 assert.deepEqual(b.nodes[0].history,[4,4]);assert.deepEqual(a.history,[4]);
 assert.deepEqual(mergeBoard(b,{order:[]}).nodes,[]);
 assert.throws(()=>mergeBoard(null,{}));assert.throws(()=>mergeBoard(b,{order:['x']}));
});

test('sample appends match window eviction for both audiences, null clears only disk, and reject a missing base',()=>{
 const sequence=50,stamps=Array.from({length:48},(_,i)=>({at:(i+1)*3000}));
 const node={id:'a',sampleSequence:sequence,sampleTimeline:stamps,history:Array(48).fill(2),diskRateHistory:[[4,8]]};
 for(const admin of [false,true]){
  const path=admin?['public','sampleSequence']:['sampleSequence'];
  const original={nodes:[admin?{public:node,notes:'keep'}:node]};
  const frame={patch:[['a',[[path,52,50,[[147000,2,null],[150000,2,null,true,[0,3072]]]]]]]};
  const merged=mergeBoard(original,frame),row=merged.nodes[0].public??merged.nodes[0];
  assert.deepEqual(row.diskRateHistory,[[0,3072]]);assert.deepEqual(row.sampleTimeline,[...stamps.slice(2),{at:147000},{at:150000,gap:true}]);
  assert.deepEqual(row.history,node.history);assert.equal(node.sampleSequence,50);
  assert.deepEqual(mergeBoard(merged,frame),merged);
  assert.throws(()=>mergeBoard(merged,{patch:[['a',[[path,54,53,[[153000,1,0]]]]]]}));
  assert.throws(()=>mergeBoard(merged,{patch:[['a',[[path,53,52,[[149999,1,0]]]]]]}));
  assert.throws(()=>mergeBoard(merged,{patch:[['a',[[path,53,52,[[153000,0,null,false,[-1,1]]]]]]]}));
  const clear=mergeBoard(merged,{patch:[['a',[[path,53,52,[[153000,0,null]]]]]]}).nodes[0];
  assert.equal('diskRateHistory' in (clear.public??clear),false);
 }
});

test('WSS delivers a snapshot and compact changes, and tears down on permission revocation',async t=>{
 const sockets=[];
 class Socket {
  constructor(url){this.url=url;sockets.push(this);}
  sendFrame(kind,payload){this.onmessage({data:JSON.stringify([kind,payload])});}
  close(){this.closed=true;}
 }
 const locationDescriptor=Object.getOwnPropertyDescriptor(globalThis,'location');
 const wsDescriptor=Object.getOwnPropertyDescriptor(globalThis,'WebSocket');
 t.after(()=>{
  for(const [k,d] of [['location',locationDescriptor],['WebSocket',wsDescriptor]]){
   if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];
  }
 });
 Object.defineProperty(globalThis,'location',{configurable:true,value:{host:'test.example:8443',protocol:'https:'}});
 Object.defineProperty(globalThis,'WebSocket',{configurable:true,value:Socket});
 const {subscribeBoard}=await import('../src/board-stream.mjs');
 let board,denied,failures=0;
 const close=subscribeBoard(true,{onData:data=>{board=data},onDenied:data=>{denied=data},onFailure:()=>failures++});
 t.after(close);
 const socket=sockets[0];assert.equal(socket.url,'wss://test.example:8443/api/admin/board-ws');
 socket.sendFrame('snapshot',{nodes:[{public:{id:'a',sampleSequence:1,sampleTimeline:[{at:123}],history:[5]}}]});
 socket.sendFrame('delta',{patch:[['a',[[['public','sampleSequence'],2,1,[[456,6,null,false,[12,0]]]]]]]});
 assert.deepEqual(board.nodes[0].public.history,[5,6]);assert.deepEqual(board.nodes[0].public.diskRateHistory,[[12,0]]);
 socket.sendFrame('ping',1);socket.sendFrame('denied',{status:401});
 assert.equal(denied.status,401);assert.equal(socket.closed,true);assert.equal(failures,0);
});
