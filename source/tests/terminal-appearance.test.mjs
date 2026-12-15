import test from 'node:test';
import assert from 'node:assert/strict';
import {terminalColors} from '../src/terminal-appearance.mjs';

test('liquid terminals share a transparent ANSI palette on desktop and phone',()=>{
 for(const theme of ['dark','light']){
  const dataset={appearance:'liquid',theme};
  const options=terminalColors(true,dataset);
  assert.deepEqual(options,terminalColors(false,dataset));
  assert.equal(options.allowTransparency,true);
  assert.match(options.theme.background,/^#[0-9a-f]{6}00$/);
  assert.notEqual(options.theme.cursor,options.theme.cursorAccent);
  for(const key of ['red','green','yellow','blue','magenta','cyan','brightBlue','foreground']){
   assert.match(options.theme[key],/^#[0-9a-f]{6}$/);
  }
  options.theme.green='changed';
  assert.notEqual(terminalColors(true,dataset).theme.green,'changed');
 }
});
test('switching the preset restores legacy phone rendering and the opaque desktop background',()=>{
 const dataset={appearance:'liquid',theme:'dark'};
 const old=terminalColors(false,dataset);
 dataset.theme='light';
 assert.notEqual(terminalColors(false,dataset).theme.cursor,old.theme.cursor);
 dataset.appearance='clear';
 assert.equal(terminalColors(true,dataset).allowTransparency,false);
 for(const mobile of [true,false])assert.equal(terminalColors(mobile,dataset).theme.background,'#183447');
});
