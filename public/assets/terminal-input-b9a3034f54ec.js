// C0 and DEL. Filenames reject every one, pasted commands allow LF and Tab.
function isControl(char){
 const code=char.charCodeAt(0);
 return code<32||code===127;
}

export function validFileName(name){
 if(!name||name==='.'||name==='..'||name.includes('/'))return false;
 for(const char of name)if(isControl(char))return false;
 return new TextEncoder().encode(name).length<=255;
}

export function encodeDownloadName(name){
 let safe='';
 for(const char of name){
  // Keep the existing length cap without splitting a supplementary character.
  if(safe.length+char.length>240)break;
  safe+=isControl(char)||char==='"'||char==='\\'?'_':char;
 }
 return encodeURIComponent(safe).replace(/'/g,'%27');
}

export function pasteBytes(input){
 const script=input.replace(/\r\n?/g,'\n').trimEnd();
 if(!script)return null;
 for(const char of script){
  if(char!=='\t'&&char!=='\n'&&isControl(char))return null;
 }
 const bytes=new TextEncoder().encode(script+'\n');
 return bytes.length<=8192?bytes:null;
}
