import test from 'node:test';
import assert from 'node:assert/strict';
import {counterText,createInterfaceChoices} from '../src/network.mjs';
import {mergeBoard} from '../src/board-stream.mjs';

test('node counts remain readable without a NIC and distinguish zero from missing or offline',()=>{
 const n={online:true,networkAvailable:false,systemCounts:{tcp:15,udp:0}};
 assert.equal(counterText(n,'tcp'),'15');
 assert.equal(counterText(n,'udp'),'0');
 assert.equal(counterText(n,'processes'),'—');
 assert.equal(counterText({online:true},'tcp'),'—');
 assert.equal(counterText({...n,online:false},'tcp'),'—');
 for(const tcp of [null,-1,0.5,Infinity,'7'])assert.equal(counterText({...n,systemCounts:{tcp}},'tcp'),'—');
});

test('public and admin patches update, partially remove and clear counters without stale values',()=>{
 for(const admin of [false,true]){
  const n={id:'a',online:true,systemCounts:{tcp:1,udp:3,processes:77}};
  let board={nodes:[admin?{public:n}:n]};
  const path=admin?['public','systemCounts']:['systemCounts'];
  const apply=ops=>{
   board=mergeBoard(board,{patch:[['a',ops]]});
   return admin?board.nodes[0].public:board.nodes[0];
  };
  const changed=apply([[[...path,'tcp'],0],[[...path,'udp']]]);
  assert.deepEqual(changed.systemCounts,{tcp:0,processes:77});
  assert.equal(counterText(changed,'udp'),'—');
  assert.equal(counterText(apply([[path]]),'tcp'),'—');
  assert.equal(counterText(apply([[path,{udp:8}]]),'udp'),'8');
  assert.equal(n.systemCounts.tcp,1);
 }
});

test('card and detail share an interface per node and follow route changes unless manually selected',()=>{
 const choices=createInterfaceChoices(),a={name:'br0'},b={name:'eth0',default:true},c={name:'wan0',default:true};
 assert.equal(choices.current('one',[a,b]),b);
 assert.equal(choices.current('one',[a,c]),c);
 choices.choose('one',[a,b],a.name);
 assert.equal(choices.current('one',[b,a]),a);
 assert.equal(choices.current('two',[a,b]),b);
 choices.choose('one',[a,b],b.name);
 assert.equal(choices.current('one',[a,c]),c);
});

test('a removed interface falls back to the default or first available interface',()=>{
 const choices=createInterfaceChoices(),a={name:'tap0'},b={name:'eth0',default:true},c={name:'wan0'};
 choices.choose('a',[a,b],a.name);
 assert.equal(choices.current('a',[c,b]),b);
 assert.equal(choices.current('a',[a,b]),b);
 assert.equal(choices.current('a',[c,a]),c);
 choices.choose('a',[a,b],a.name);
 assert.equal(choices.current('a',[]),undefined);
 assert.equal(choices.current('a',[a,b]),b);
});

test('a second default interface can be selected when IPv4 and IPv6 use different NICs',()=>{
 const choices=createInterfaceChoices(),v4={name:'eth0',default:true},v6={name:'eth0.10',default:true};
 const list=[v4,v6];
 assert.equal(choices.current('host',list),v4);
 choices.choose('host',list,v6.name);
 assert.equal(choices.current('host',list),v6);
 choices.choose('host',list,v4.name);
 assert.equal(choices.current('host',[v6,v4]),v6);
});
