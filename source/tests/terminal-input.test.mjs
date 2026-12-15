import test from 'node:test';
import assert from 'node:assert/strict';
import {controlKey} from '../src/terminal-keys.mjs';
import {validFileName,encodeDownloadName,pasteBytes} from '../src/terminal-input.mjs';

test('Ctrl maps ASCII letters and @ [ backslash ] ^ _ only',()=>{
 const shortcuts='@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_';
 for(let i=0;i<128;i++){
  const key=String.fromCharCode(i);
  const index=shortcuts.indexOf(key.toUpperCase());
  assert.equal(controlKey(key),index<0?key:String.fromCharCode(index));
 }
 for(const key of ['','羽','🙂','abc','\x1b[A'])assert.equal(controlKey(key),key);
});

test('file names reject C0, DEL, slash and dot paths and enforce the UTF-8 byte limit',()=>{
 for(let i=0;i<=127;i++){
  const char=String.fromCharCode(i);
  assert.equal(validFileName('a'+char+'b'),i>=32&&i!==127&&char!=='/');
 }
 for(const name of ['','.','..','羽'.repeat(86),'x'.repeat(256)])assert(!validFileName(name));
 for(const name of ['.wren','a\\b','羽'.repeat(85),'a\u0085b'])assert(validFileName(name));
});

test('download names replace unsafe header characters and keep whole code points',()=>{
 for(let i=0;i<=127;i++){
  const char=String.fromCharCode(i);
  assert.equal(decodeURIComponent(encodeDownloadName(char)),i<32||i===127||char==='"'||char==='\\'?'_':char);
 }
 assert.equal(encodeDownloadName("a'b.txt"),'a%27b.txt');
 assert.equal(decodeURIComponent(encodeDownloadName('羽迹.txt')),'羽迹.txt');
 assert.equal(encodeDownloadName('x'.repeat(239)+'🙂'),'x'.repeat(239));
 assert.equal(decodeURIComponent(encodeDownloadName('x'.repeat(238)+'🙂')),'x'.repeat(238)+'🙂');
});

test('pasted commands preserve tabs and normalize line endings, reject other embedded controls',()=>{
 for(let i=0;i<128;i++){
  const char=String.fromCharCode(i),bytes=pasteBytes('a'+char+'b');
  if(i===127||(i<32&&![9,10,13].includes(i)))assert.equal(bytes,null);
  else assert.equal(new TextDecoder().decode(bytes),'a'+(i===13?'\n':char)+'b\n');
 }
 assert.equal(new TextDecoder().decode(pasteBytes('one\r\ntwo\r  ')),'one\ntwo\n');
 assert.equal(pasteBytes('\n  \t'),null);
 assert.equal(pasteBytes('羽'.repeat(2730)+'x').length,8192);
 assert.equal(pasteBytes('羽'.repeat(2730)+'xy'),null);
});
