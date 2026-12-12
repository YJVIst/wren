import test from 'node:test';
import assert from 'node:assert/strict';
import {formatBytes} from '../src/network.mjs';

test('compact speeds distinguish idle and missing data and fit the card columns',()=>{
 assert.equal(formatBytes(0,true),'0 B');
 assert.equal(formatBytes(null,true),'—');
 assert.equal(formatBytes(1023*1024**2,true),'1023 MiB');
 assert.equal(formatBytes(1024**2-1,true),'1 MiB');
});

test('the detail view retains precision for the current reading',()=>{
 assert.equal(formatBytes(4209253,true),'4 MiB');
 assert.equal(formatBytes(4209253),'4.01 MiB');
});
