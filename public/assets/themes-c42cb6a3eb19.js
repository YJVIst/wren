import {acceptAppearance,previewAppearance,endAppearancePreview} from "/assets/appearance-262b3f726ac0.js";
const choices=[['default','默认','保留当前液态玻璃外观'],['liquid','纯液态玻璃','全透明折光 · 图片或视频'],['clear','清透玻璃','清透边缘与轻盈层次'],['sketch','简笔画','纸面、线条与手绘边框'],['anime','纯二次元','晴空、樱色与插画背景'],['seasons','四季','水彩山湖 · 每季 1 分钟']];
const empty=()=>({revision:'',preset:'default',accent:'',background:null,favicon:null,backgroundDim:20,backgroundBlur:0,brandIcon:true,customCss:'',palette:{light:{},dark:{}},package:null});
const defaultColors={liquid:'#75f9e2',default:'#226c61',clear:'#326a83',sketch:'#5a624d',anime:'#a65077',seasons:'#376956'};
async function convert(file,icon){
 if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('请选择 PNG、JPG 或 WebP 图片');
 if(file.size>8*1024*1024)throw Error('图片最大 8 MiB');
 const bitmap=await createImageBitmap(file);
 try{
  const edge=icon?192:1920,scale=Math.min(1,edge/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext('2d');if(!icon){ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);}ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,icon?'image/png':'image/jpeg',.85));if(!blob)throw Error('图片转换失败');
  if(blob.size>(icon?192:1536)*1024)throw Error('图片压缩后仍过大，请降低尺寸');
  const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('无法读取图片'));reader.readAsDataURL(blob);});
  return {mime:blob.type,data};
 }finally{bitmap.close();}
}
const videoLimit=64*1024*1024,partSize=2*1024*1024;
function readPart(blob){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result).split(',')[1]);
  reader.onerror=()=>reject(Error('无法读取视频'));
  reader.readAsDataURL(blob);
 });
}
async function moviePoster(file){
 if(!file.size||file.size>videoLimit)throw Error('请选择 64 MiB 以内的 MP4 视频');
 const v=document.createElement('video'),url=URL.createObjectURL(file);
 v.muted=true;v.playsInline=true;v.preload='auto';
 let timer;
 try{
  await new Promise((resolve,reject)=>{
   const failed=()=>reject(Error('视频无法解码，请使用 H.264 编码的 MP4'));
   timer=setTimeout(failed,20000);
   v.onerror=failed;v.onloadeddata=resolve;v.src=url;
  });
  if(!v.videoWidth||!v.videoHeight||!Number.isFinite(v.duration)||v.duration<=0)throw Error('视频尺寸或时长无效');
  const scale=Math.min(1,1280/Math.max(v.videoWidth,v.videoHeight));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(v.videoWidth*scale));canvas.height=Math.max(1,Math.round(v.videoHeight*scale));
  canvas.getContext('2d').drawImage(v,0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.8));
  if(!blob||blob.size>1536*1024)throw Error('视频封面生成失败');
  return {mime:blob.type,data:await readPart(blob)};
 }finally{
  clearTimeout(timer);v.onloadeddata=v.onerror=null;
  v.removeAttribute('src');v.load();URL.revokeObjectURL(url);
 }
}
async function uploadMovie(api,file,revision,signal,progress){
 let offset=0,id='';
 while(offset<file.size){
  signal.throwIfAborted();
  const end=Math.min(offset+partSize,file.size);
  const data=await readPart(file.slice(offset,end));
  const r=await api('/api/admin/theme/video','POST',{id,revision,offset,total:file.size,data},{signal});
  if(r.offset!==end||!/^[0-9a-f]{32}$/.test(r.id)||(id&&r.id!==id))throw Error('视频上传不完整，请重新保存');
  id=r.id;offset=end;progress(Math.round(offset/file.size*100));
 }
 return id;
}
export async function showThemes({panel,el,api,heading,toast}){
 const box=el('section','glass admin-box theme-settings');box.id='theme-settings';box.append(heading('主题','保存后对全站访客生效'));const body=el('div');body.textContent='正在读取…';box.append(body);panel.append(box);
 let documentValue,draft,busy=false,localURLs=[],conversion=0;
 let movieFile=null,previewURL='';
 const cancel=new AbortController();
 function clearMovie(){if(previewURL)URL.revokeObjectURL(previewURL);movieFile=null;previewURL='';}
 function cleanup(){cancel.abort();clearMovie();conversion++;for(const u of localURLs)URL.revokeObjectURL(u);localURLs=[];endAppearancePreview();}
 const observer=new MutationObserver(()=>{if(!box.isConnected){cleanup();observer.disconnect();}});observer.observe(document.querySelector('#admin-view'),{childList:true,subtree:true});
 const alive=()=>box.isConnected;
 try{documentValue=await api('/api/admin/theme');if(!alive())return;acceptAppearance(documentValue);draft=structuredClone(documentValue.theme);render();}catch(e){if(alive())body.textContent=e.message;}
 function render(){
  for(const u of localURLs)URL.revokeObjectURL(u);localURLs=[];body.replaceChildren();const form=el('form','theme-form');form.id='theme-form';const error=el('p','form-error');error.id='theme-error';error.setAttribute('role','alert');
  const packageTools=el('div','theme-package-tools'),upload=el('input'),importButton=el('button','secondary-button','上传主题包'),exportButton=el('button','table-button','导出已保存主题');
  upload.type='file';upload.accept='.json,application/json';upload.name='themePackage';upload.hidden=true;importButton.type=exportButton.type='button';importButton.onclick=()=>upload.click();
  const doc=el('a','','主题开发文档');doc.href='/assets/theme-guide-8fac0cdba0ed.md';doc.download='羽迹探针-主题开发文档.md';
  const example=el('a','','下载示例主题');example.href='/assets/theme-example-48f43e79899d.json';example.download='waterside.yuji-theme.json';
  packageTools.append(importButton,exportButton,upload,doc,example,el('p','','上传 .yuji-theme.json 文件，最大 3 MiB；预览满意后保存。'));
  if(draft.package)packageTools.append(el('p','theme-package-info',draft.package.name+' · '+draft.package.version+(draft.package.author?' · '+draft.package.author:'')));
  form.append(packageTools);
  upload.onchange=async()=>{const file=upload.files[0];upload.value='';if(!file||busy)return;error.textContent='';const run=++conversion;setBusy(true);try{
   if(file.size>3*1024*1024)throw Error('主题包最大 3 MiB');if(!file.name.toLowerCase().endsWith('.json'))throw Error('请选择 JSON 格式的主题包');let value;try{value=JSON.parse(await file.text());}catch{throw Error('主题包不是有效的 JSON 文件');}
   const result=await api('/api/admin/theme/import','POST',value);if(!alive()||run!==conversion)return;endAppearancePreview();clearMovie();draft=structuredClone(result.theme);render();previewAppearance(result,()=>body.querySelector('form')?.requestSubmit());toast('主题已载入预览，保存后对全站生效');
  }catch(e){if(alive())error.textContent=e.message;}finally{if(alive()&&run===conversion)setBusy(false);}};
  exportButton.onclick=async()=>{if(busy)return;error.textContent='';setBusy(true);try{const value=await api('/api/admin/theme/export');if(!alive())return;const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=value.metadata.id+'.yuji-theme.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){if(alive())error.textContent=e.message;}finally{if(alive())setBusy(false);}};
  const presets=el('fieldset','theme-presets');presets.append(el('legend','sr-only','选择主题'));
  for(const [id,name,description]of [...choices,...(draft.package?[['package',draft.package.name,'已上传 · '+draft.package.version]]:[])]){
   const label=el('label','theme-choice'),radio=el('input');radio.type='radio';radio.name='preset';radio.value=id;radio.checked=draft.package?id==='package':draft.preset===id;if(id==='package')label.classList.add('theme-choice-package');
   const sample=el('span','theme-sample theme-sample-'+id);sample.setAttribute('aria-hidden','true');const mock=el('span','sample-window');mock.append(el('span','sample-dot'),el('span','sample-line'),el('span','sample-bars'));sample.append(mock);
   const title=el('span','theme-choice-title',name),note=el('span','theme-choice-note',description);label.append(radio,sample,title,note);presets.append(label);
   radio.onchange=()=>{if(id==='package')return;endAppearancePreview();if(draft.package){draft={...empty(),revision:draft.revision,preset:id};clearMovie();render();return;}draft.preset=id;render();};
  }
  form.append(presets);
  const custom=el('div','theme-custom'),left=el('div','theme-fields'),right=el('div','theme-fields');
  const baseColor=()=>{const value=draft.palette?.[document.documentElement.dataset.theme==='dark'?'dark':'light']?.accent||defaultColors[draft.preset];return value.length===4?'#'+[...value.slice(1)].map(v=>v+v).join(''):value;};
  const colorField=el('label','form-field','主题色'),colorRow=el('span','theme-color-row'),color=el('input');color.type='color';color.name='accent';color.value=draft.accent||baseColor();const colorText=el('input');colorText.name='accentHex';colorText.value=draft.accent||baseColor();colorText.maxLength=7;colorText.pattern='#[a-fA-F0-9]{6}';colorText.setAttribute('aria-label','主题色十六进制值');
  const useDefault=el('label','check-field'),defaultInput=el('input');defaultInput.type='checkbox';defaultInput.name='defaultAccent';defaultInput.checked=!draft.accent;useDefault.append(defaultInput,document.createTextNode('使用主题默认色'));
  const setColor=value=>{draft.accent=value;defaultInput.checked=false;color.value=value;colorText.value=value;};
  color.oninput=()=>setColor(color.value);colorText.onchange=()=>{if(/^#[0-9a-f]{6}$/i.test(colorText.value))setColor(colorText.value);};
  defaultInput.onchange=()=>{draft.accent=defaultInput.checked?'':color.value;if(defaultInput.checked){color.value=baseColor();colorText.value=color.value;}};
  colorRow.append(color,colorText);colorField.append(colorRow);left.append(colorField,useDefault);
  const liquid=draft.preset==='liquid';
  function mediaField(key,labelText,icon){
   const movies=liquid&&!icon;
   const area=el('div','theme-media'),label=el('label','form-field',labelText),input=el('input');
   input.type='file';input.name=key;input.accept='image/png,image/jpeg,image/webp'+(movies?',video/mp4,.mp4':'');
   input.className='theme-file-input';label.append(input);
   const sample=el('div',icon?'theme-icon-preview':'theme-image-preview'),status=el('span','theme-file-status');
   const remove=el('button','table-button','恢复主题默认');remove.type='button';status.setAttribute('role','status');
   let imageURL='';
   function draw(){
    sample.replaceChildren();
    if(imageURL){URL.revokeObjectURL(imageURL);localURLs=localURLs.filter(x=>x!==imageURL);imageURL='';}
    const hasFilm=!icon&&(movieFile||draft.video);
    const value=hasFilm&&!movies?null:draft[key];
    status.textContent=hasFilm&&movies?(movieFile?'待保存 · '+(movieFile.size/1048576).toFixed(1)+' MiB':'视频已设置'):value?'已设置':'使用主题默认';
    remove.disabled=!value;
    if(!value){delete remove.dataset.busy;sample.append(el('span','',icon?'站点图标':'背景预览'));return;}
    const bytes=Uint8Array.from(atob(value.data),c=>c.charCodeAt(0));
    imageURL=URL.createObjectURL(new Blob([bytes],{type:value.mime}));localURLs.push(imageURL);
    const img=el('img');img.src=imageURL;img.alt=labelText;sample.append(img);
    if(hasFilm&&movies)sample.append(el('span','theme-film-label','视频 · 循环播放'));
   }
   input.onchange=async()=>{
    const file=input.files[0];if(!file||busy)return;
    const run=++conversion;error.textContent='';setBusy(true);status.textContent='正在处理…';
    try{
     const movie=movies&&(file.type==='video/mp4'||/\.mp4$/i.test(file.name));
     const value=movie?await moviePoster(file):await convert(file,icon);
     if(!alive()||run!==conversion)return;
     endAppearancePreview();
     if(!icon){
      clearMovie();delete draft.video;
      if(movie){movieFile=file;previewURL=URL.createObjectURL(file);}
     }
     draft[key]=value;draw();
    }catch(e){if(alive()){error.textContent=e.message;draw();}}
    finally{input.value='';if(alive()&&run===conversion)setBusy(false);}
   };
   remove.onclick=()=>{endAppearancePreview();if(!icon){clearMovie();delete draft.video;}draft[key]=null;draw();};
   const actions=el('div','theme-media-actions');actions.append(status,remove);area.append(label);
   if(movies)area.append(el('p','form-footnote','图片支持 PNG、JPG、WebP，最大 8 MiB。视频支持 MP4，最大 64 MiB，推荐 H.264。保存后原视频公开，静音循环播放。主题包与面板备份保留静态封面。'));
   area.append(sample,actions);draw();return area;
  }
  if(draft.preset==='seasons')left.append(el('p','form-notice','春、夏、秋、冬各 1 分钟，风景渐变衔接。页面底部可暂停动画。'));
  else left.append(mediaField('background',liquid?'背景图片或视频':'背景图',false));
  function range(labelText,name,min,max,suffix){const label=el('label','form-field'),header=el('span','theme-range-label'),output=el('output','',draft[name]+suffix),input=el('input');input.type='range';input.name=name;input.min=min;input.max=max;input.value=draft[name];input.oninput=()=>{draft[name]=Number(input.value);output.textContent=input.value+suffix;};header.append(document.createTextNode(labelText),output);label.append(header,input);return label;}
  const ranges=el('div','form-columns');ranges.append(range('背景遮罩','backgroundDim',0,85,'%'),range('背景模糊','backgroundBlur',0,24,' px'));left.append(ranges);
  if(liquid){
   draft.backgroundX??=50;draft.glassBlur??=3;
   const lens=el('div','form-columns');
   lens.append(range('横向取景','backgroundX',0,100,'%'),range('玻璃模糊','glassBlur',0,24,' px'));
   left.append(lens);
  }
  right.append(mediaField('favicon','站点图标',true));const brand=el('label','check-field'),brandInput=el('input');brandInput.type='checkbox';brandInput.name='brandIcon';brandInput.checked=draft.brandIcon;brandInput.onchange=()=>draft.brandIcon=brandInput.checked;brand.append(brandInput,document.createTextNode('同时用于左上角站点标识'));right.append(brand,el('p','form-footnote','PNG、JPG、WebP 图片，上传时自动压缩。'));
  const cssLabel=el('label','form-field','局部样式覆盖'),css=el('textarea');css.name='customCss';css.rows=7;css.maxLength=4096;css.spellcheck=false;css.placeholder='.server-card { border-radius: 18px; }\n.node-title { font-size: 16px; }';css.value=draft.customCss;css.oninput=()=>draft.customCss=css.value;cssLabel.append(css);right.append(cssLabel);
  const help=el('details','theme-css-help');help.append(el('summary','','可用的局部样式'));help.append(el('p','','选择器：.server-card、.node-title、.card-footer、.toolbar、.brand-mark、.brand-name、.footer、.admin-box、.node-dialog。每组使用一个选择器。'),el('p','','属性：color、background-color、border-color（十六进制或 transparent）；border-radius（0–40px）；border-width（0–3px）；font-size（11–32px）；font-weight（400/500/600/700）；letter-spacing（0–4px）。'));right.append(help);custom.append(left,right);form.append(custom);
  const actions=el('div','theme-actions'),save=el('button','primary-button','保存主题'),preview=el('button','secondary-button','预览整个站点'),reset=el('button','table-button','恢复默认设置');save.type='submit';preview.type='button';reset.type='button';actions.append(save,preview,reset);
  function setBusy(value){
   busy=value;save.textContent='保存主题';
   for(const input of form.elements){
    if(value){if(!input.disabled){input.dataset.busy='yes';input.disabled=true;}}
    else if(input.dataset.busy){delete input.dataset.busy;input.disabled=false;}
   }
  }
  async function submit(previewOnly){
   if(busy||!form.reportValidity())return;error.textContent='';setBusy(true);
   try{
    const value={...draft};
    if(!liquid){delete value.backgroundX;delete value.glassBlur;}
    if((draft.video||movieFile)&&!liquid){delete value.video;value.background=null;}
    if(movieFile&&liquid&&!previewOnly){
     value.video=await uploadMovie(api,movieFile,draft.revision,cancel.signal,n=>{save.textContent='正在上传 '+n+'%';});
     if(!alive())return;
    }
    const result=await api('/api/admin/theme'+(previewOnly?'/preview':''),previewOnly?'POST':'PUT',value);
    if(!alive())return;
    if(previewOnly)previewAppearance(result,()=>form.requestSubmit(),liquid?previewURL:'');
    else{documentValue=result;draft=structuredClone(result.theme);acceptAppearance(result);endAppearancePreview();clearMovie();render();toast('主题已保存');}
   }catch(e){if(alive())error.textContent=e.message;}finally{if(alive())setBusy(false);}
  }
  form.onsubmit=e=>{e.preventDefault();submit(false);};preview.onclick=()=>submit(true);
  reset.onclick=()=>{endAppearancePreview();clearMovie();draft={...empty(),revision:documentValue.theme.revision};render();};
  form.append(error,actions);body.append(form);
 }
}
