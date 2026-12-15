import test from 'node:test';
import assert from 'node:assert/strict';
import {mountBackground} from '../src/liquid.mjs';

class Player extends EventTarget {
 constructor(){
  super();this.dataset={};this.classList=new Set();this.classList.remove=name=>this.classList.delete(name);
  this.paused=true;
 }
 play(){this.paused=false;this.onplaying?.();return Promise.resolve();}
 pause(){this.paused=true;}
 setAttribute(name,value){this[name]=value;}
 hasAttribute(name){return name in this;}
 removeAttribute(name){delete this[name];}
 load(){}
 remove(){this.removed=true;}
}
function setup(t,reduced=false,saveData=false,grid,profiles,compact=false){
 const doc=new EventTarget(),preference=Object.assign(new EventTarget(),{matches:reduced});
 const connection=Object.assign(new EventTarget(),{saveData});
 let video;
 doc.createElement=name=>{assert.equal(name,'video');return new Player();};
 for(const [name,value] of Object.entries({document:doc,navigator:{connection},matchMedia:q=>q.includes('max-width')?{matches:compact}:preference,
  localStorage:{getItem:()=> 'yes'}})){
  const old=Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{value,configurable:true});
  t.after(()=>{if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];});
 }
 const destroy=mountBackground({append:node=>{video=node;}},'blob:test',grid,profiles);
 function visibility(hidden){doc.hidden=hidden;doc.dispatchEvent(new Event('visibilitychange'));}
 return {video,preference,connection,visibility,destroy};
}

test('silent loop has no footer control, ignores old pause preference and follows tab visibility',t=>{
 const {video,visibility,destroy}=setup(t);
 assert(video.loop&&video.muted&&video.playsInline&&!video.paused);
 visibility(true);assert(video.paused);
 visibility(false);assert(!video.paused);
 destroy();visibility(false);
 assert(video.paused&&video.removed);
 assert.equal(video.src,undefined);
});

test('motion preference and playback errors preserve the poster',t=>{
 const {video,preference,destroy}=setup(t,true);
 assert(video.paused);assert.equal(video.src,undefined);
 preference.matches=false;preference.dispatchEvent(new Event('change'));
 assert.equal(video.src,'blob:test');assert(video.classList.has('playing'));
 video.onerror();assert(!video.classList.has('playing'));
 destroy();
});
test('data saver avoids fetching movies and can change during playback',t=>{
 const {video,connection,destroy}=setup(t,false,true);
 assert.equal(video.src,undefined);
 connection.saveData=false;connection.dispatchEvent(new Event('change'));
 assert(!video.paused);
 connection.saveData=true;connection.dispatchEvent(new Event('change'));
 assert(video.paused&&!video.classList.has('playing'));
 destroy();connection.saveData=false;connection.dispatchEvent(new Event('change'));
 assert.equal(video.src,undefined);
});

function loading(t){
 let change,frame,detached=false,busy=true;
 class Observer{
  constructor(callback){change=callback;}
  observe(){}
  disconnect(){detached=true;}
 }
 const globals={MutationObserver:Observer,requestAnimationFrame:callback=>{frame=callback;return 1;},cancelAnimationFrame:()=>{frame=null;}};
 for(const [name,value] of Object.entries(globals)){
  const old=Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{value,configurable:true});
  t.after(()=>{if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];});
 }
 const app=setup(t,false,false,{hasAttribute:()=>busy});
 return {...app,ready(){busy=false;change();},paint(){const next=frame;frame=null;next?.();},detached:()=>detached};
}
test('loading board paints its first snapshot before starting a movie',t=>{
 const state=loading(t);
 state.visibility(false);
 assert.equal(state.video.src,undefined);
 state.ready();state.paint();
 assert.equal(state.video.src,undefined);
 state.paint();
 assert.equal(state.video.src,'blob:test');assert(state.detached());
 state.destroy();
});
test('switching themes during the first paint cancels queued playback',t=>{
 const state=loading(t);
 state.ready();state.paint();state.destroy();state.paint();
 assert(state.detached()&&state.video.paused&&state.video.removed);
 assert.equal(state.video.src,undefined);
});

for(const compact of [true,false]){
 test('pick a local '+(compact?'mobile':'desktop')+' movie once and retry the original only once',t=>{
  const {video,destroy}=setup(t,false,false,null,['mobile','desktop'],compact);
  assert.equal(video.src,'blob:test/'+(compact?'mobile':'desktop'));
  video.onerror();
  assert.equal(video.src,'blob:test');
  video.onerror();
  assert(!video.classList.has('playing'));
  destroy();
 });
}
test('unavailable renditions, arbitrary strings and data saver cannot trigger an extra request',t=>{
 const {video,connection,destroy}=setup(t,false,true,null,['mobile','https://example.invalid']);
 assert.equal(video.src,undefined);
 connection.saveData=false;connection.dispatchEvent(new Event('change'));
 assert.equal(video.src,'blob:test');destroy();
});
