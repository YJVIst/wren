import test from 'node:test';
import assert from 'node:assert/strict';
import {verificationPassword} from '../src/operations.mjs';

function verificationField(options){
 const events=new Map();
 const input={
  dataset:{},value:'saved',autofilled:false,setAttribute(){},
  matches(){return this.autofilled;},
  addEventListener(type,fn){events.set(type,fn);},
  focus(){this.fire('focus');},
  fire(type,props){events.get(type)({isTrusted:true,...props});}
 };
 const css=globalThis.CSS;
 try{
  globalThis.CSS={supports:()=>true};
  return {input,take:verificationPassword(input,options)};
 }finally{
  if(css===undefined)delete globalThis.CSS;
  else globalThis.CSS=css;
 }
}

test('autofocus and password manager writes cannot supply a verification password',()=>{
 const {input,take}=verificationField();
 input.focus();
 assert.equal(input.value,'');
 assert(input.readOnly);
 input.value='silent';
 assert.throws(take,/重新输入/);
 input.fire('pointerdown');
 input.value='synthetic';
 input.fire('input',{isTrusted:false,inputType:'insertText'});
 assert.equal(input.value,'');
 input.fire('click');
 input.value='saved';
 input.autofilled=true;
 input.fire('input',{inputType:'insertText'});
 assert.throws(take,/重新输入/);
 assert.equal(input.value,'');
});

test('verification accepts a deliberate edit once and clears it even before the request resolves',()=>{
 for(const [start,inputType] of [['keydown','insertText'],['pointerdown','insertCompositionText'],['paste','insertFromPaste']]){
  const {input,take}=verificationField();
  input.fire(start,{key:'a'});
  input.focus();
  assert(!input.readOnly);
  input.value='example';
  input.fire('input',{inputType});
  input.fire('blur');
  assert.equal(take(),'example');
  assert.equal(input.value,'');
  assert(input.readOnly);
  assert.throws(take,/重新输入/);
 }
});

test('manual backup and restore reject saved logins and use a passphrase prompt',()=>{
 const {input,take}=verificationField({message:'请手动输入备份口令'});
 assert(input.required);
 input.fire('click');
 input.value='autofilled';
 input.autofilled=true;
 assert.throws(take,/备份口令/);
 assert.equal(input.value,'');
 assert(input.readOnly);
});

test('scheduled backup can keep an existing secret but cannot replace it with an autofill',()=>{
 const {input,take}=verificationField({required:false});
 assert.equal(input.required,false);
 assert.equal(take(),'');
 input.value='silent';
 assert.throws(take,/重新输入/);
 assert.equal(input.value,'');
 input.fire('paste');
 input.value='deliberate';
 input.fire('input',{inputType:'insertFromPaste'});
 assert.equal(take(),'deliberate');
 assert.equal(take(),'');
});
