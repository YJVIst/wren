import test from 'node:test';
import assert from 'node:assert/strict';
import {createPager} from '../src/pagination.mjs';

test('pagination waits for the first range and hides on a single page',()=>{
 const el=()=>({options:{length:1},setAttribute(){},append(){}});
 const pager=createPager(el,()=>{},60,'服务器看板');
 assert.equal(pager.root.hidden,true);
 assert.deepEqual(pager.range(16),{page:1,pages:1,start:0,end:16});
 assert.equal(pager.root.hidden,true);
});
