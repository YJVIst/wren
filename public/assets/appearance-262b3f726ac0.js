const presetStyles={
 liquid:"/assets/theme-liquid-d58e378beafb.css",
 clear:"/assets/theme-clear-e2b6f6242dea.css",
 sketch:"/assets/theme-sketch-981907765040.css",
 anime:"/assets/theme-anime-40b6c660f35a.css",
 seasons:"/assets/theme-seasons-6f58b40fa154.css"
};
let presetLink;
function selectPreset(preset){
 const url=presetStyles[preset];
 if(!url){presetLink?.remove();presetLink=null;return;}
 if(presetLink?.getAttribute('href')===url)return;
 const link=document.createElement('link');link.rel='stylesheet';link.href=url;
 link.onerror=()=>{if(link===presetLink){link.remove();presetLink=null;}};
 style.before(link);presetLink?.remove();presetLink=link;
}
const presets=new Set(['default',...Object.keys(presetStyles)]);
let epoch=0,saved=null,shown=null,inflight=null,previewing=false,urls={background:null,favicon:null},imageKeys={},brandOriginal=null;
const root=document.documentElement;
// Backdrop sampling is expensive while cards move. Keep the original glass at
// rest and suspend that filter only on the dashboard, never behind an open modal.
let motionTimer=0;
function endMotion(){clearTimeout(motionTimer);motionTimer=0;root.classList.remove('theme-in-motion');}
function beginMotion(delay=180){
 if(document.querySelector('dialog[open]')){endMotion();return;}
 if(document.hidden||['sketch','seasons','liquid'].includes(root.dataset.appearance))return;
 if(!root.classList.contains('theme-in-motion'))root.classList.add('theme-in-motion');
 clearTimeout(motionTimer);motionTimer=setTimeout(endMotion,delay);
}
function scrollMotion(event){if(!(event.target instanceof Element&&event.target.closest('#terminal-dialog')))beginMotion();}
window.addEventListener('scroll',scrollMotion,{capture:true,passive:true});
window.addEventListener('wheel',scrollMotion,{passive:true});
window.addEventListener('touchmove',scrollMotion,{passive:true});
document.addEventListener('transitionrun',event=>{if(event.propertyName==='transform'&&event.target.matches?.('.server-card'))beginMotion(260);});
document.addEventListener('visibilitychange',()=>{if(document.hidden)endMotion();});

let scenery=null,sceneryEpoch=0,sceneryKind='';
function sceneryFor(preset){
 const kind=preset==='seasons'?preset:'',epoch=++sceneryEpoch;
 layer.classList.toggle('has-season-scene',!!kind);
 if(kind!==sceneryKind){scenery?.destroy();scenery=null;sceneryKind=kind;}
 if(kind&&!scenery)import("/assets/seasons-18498b85a072.js").then(({mountSeasons})=>{
  if(epoch===sceneryEpoch&&root.dataset.appearance===kind&&!scenery)scenery=mountSeasons(layer);
 }).catch(()=>{});
}
const style=document.createElement('style');style.id='appearance-overrides';document.head.append(style);
const layer=document.createElement('div');layer.className='theme-background';layer.setAttribute('aria-hidden','true');document.body.prepend(layer);
// The controller can hint the built-in palette before the poster arrives.
if(root.dataset.appearance==='liquid')selectPreset('liquid');
function decodeImage(data){
 if(Uint8Array.fromBase64)return Uint8Array.fromBase64(data);
 const binary=atob(data),bytes=new Uint8Array(binary.length);
 for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
 return bytes;
}
function blobURL(value,key){
 const fingerprint=value?.mime+':'+value?.data;
 if(imageKeys[key]===fingerprint)return urls[key];
 if(urls[key])URL.revokeObjectURL(urls[key]);urls[key]=null;imageKeys[key]=fingerprint;
 if(!value||!['image/png','image/jpeg','image/webp'].includes(value.mime)||typeof value.data!=='string'||value.data.length>2200000)return null;
 try{const bytes=decodeImage(value.data);return urls[key]=URL.createObjectURL(new Blob([bytes],{type:value.mime}));}catch{return null;}
}
function luminance(rgb){return rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);}
function colors(){
 const t=shown?.theme;root.classList.toggle('has-package-background-color',!!(t?.package&&t?.palette?.[root.dataset.theme==='dark'?'dark':'light']?.bg));for(const v of ['--accent','--accent-wash','--focus','--chart','--theme-button-color','--theme-button-text'])root.style.removeProperty(v);
 if(!t||!/^#[0-9a-f]{6}$/i.test(t.accent))return;
 const rgb=[1,3,5].map(n=>parseInt(t.accent.slice(n,n+2),16)),dark=root.dataset.theme==='dark';let text=rgb.slice();
 const background=dark?.035:.88;
 for(let n=0;n<16;n++){const l=luminance(text),ratio=(Math.max(l,background)+.05)/(Math.min(l,background)+.05);if(ratio>=4.5)break;text=text.map(v=>Math.round(v+(dark?255-v:-v)*.13));}
 const hex='#'+text.map(v=>v.toString(16).padStart(2,'0')).join('');
 root.style.setProperty('--accent',hex);root.style.setProperty('--focus',hex);root.style.setProperty('--chart',hex);
 root.style.setProperty('--accent-wash','rgb('+rgb.join(' ')+' / 12%)');
 root.style.setProperty('--theme-button-color',t.accent);root.style.setProperty('--theme-button-text',luminance(rgb)>.179?'#15202b':'#ffffff');
}
let film='',filmEpoch=0,releaseFilm;
function setFilm(src,profiles){
 if(film===src)return;
 const version=++filmEpoch;
 releaseFilm?.();releaseFilm=null;film=src;
 if(src)import("/assets/liquid-ca0d24d545c8.js").then(({mountBackground})=>{
  if(version===filmEpoch)releaseFilm=mountBackground(layer,src,document.querySelector('#server-grid[aria-busy="true"]'),profiles);
 }).catch(()=>{if(version===filmEpoch)film='';});
}
function apply(doc,previewFilm=''){
 if(!doc?.theme)return;endMotion();shown=doc;const t=doc.theme;
 root.dataset.themePackage=t.package?.id||'';root.dataset.appearance=presets.has(t.preset)?t.preset:'default';
 selectPreset(root.dataset.appearance);
 sceneryFor(t.preset);
 const movie=/^[a-f0-9]{32}$/.test(t.video||'')?'/api/public/theme/video/'+t.video:'';
 setFilm(t.preset==='liquid'?(previewFilm||movie):'',previewFilm?null:doc.videoProfiles);
 const background=blobURL(['seasons'].includes(t.preset)?null:t.background,'background');root.classList.toggle('has-theme-background',!!background);
 layer.style.setProperty('--theme-image',background?'url("'+background+'")':'none');layer.style.setProperty('--theme-dim',String(Math.min(85,Math.max(0,t.backgroundDim??20))/100));layer.style.setProperty('--theme-blur',Math.min(24,Math.max(0,t.backgroundBlur??0))+'px');
 if(t.preset==='liquid'){
  layer.style.setProperty('--frame-x',Math.min(100,Math.max(0,t.backgroundX??50))+'%');
  layer.style.setProperty('--film-scale',String(1+Math.min(24,Math.max(0,t.backgroundBlur??0))/250));
  root.style.setProperty('--glass-blur',Math.min(24,Math.max(0,t.glassBlur??3))+'px');
 }else{
  layer.style.removeProperty('--frame-x');layer.style.removeProperty('--film-scale');root.style.removeProperty('--glass-blur');
 }
 const favicon=blobURL(t.favicon,'favicon'),link=document.querySelector('link[rel=icon]');link.href=favicon||'/favicon.svg';link.type=favicon?t.favicon.mime:'image/svg+xml';
 const mark=document.querySelector('.brand-mark');if(!brandOriginal)brandOriginal=mark.firstElementChild.cloneNode(true);
 if(favicon&&t.brandIcon){const img=document.createElement('img');img.className='custom-brand-icon';img.alt='';img.src=favicon;mark.replaceChildren(img);mark.classList.add('has-custom-icon');}else{mark.replaceChildren(brandOriginal.cloneNode(true));mark.classList.remove('has-custom-icon');}
 style.textContent=typeof doc.css==='string'?doc.css:'';
 colors();
}
new MutationObserver(colors).observe(root,{attributes:true,attributeFilter:['data-theme']});
export function acceptAppearance(doc){epoch++;saved=doc;if(!previewing)apply(doc);}
export async function refreshAppearance(revision){
 if(saved&&(revision===undefined||saved.theme.revision===revision))return;
 if(inflight)return inflight;
 const generation=epoch;inflight=(async()=>{try{const r=await fetch('/api/public/theme',{credentials:'same-origin',priority:'low'});if(r.ok){const doc=await r.json();if(generation===epoch)acceptAppearance(doc);}}catch{}finally{inflight=null;}})();return inflight;
}
export function endAppearancePreview(){previewing=false;document.querySelector('#theme-preview-banner')?.remove();if(saved)apply(saved);}
export function previewAppearance(doc,save,previewFilm=''){
 document.querySelector('#theme-preview-banner')?.remove();previewing=true;apply(doc,previewFilm);
 const banner=document.createElement('div');banner.id='theme-preview-banner';banner.setAttribute('role','status');const text=document.createElement('span');text.textContent='主题预览';
 const cancel=document.createElement('button');cancel.type='button';cancel.textContent='退出预览';cancel.onclick=endAppearancePreview;
 const commit=document.createElement('button');commit.type='button';commit.textContent='保存主题';commit.onclick=save;banner.append(text,cancel,commit);document.body.append(banner);
}
refreshAppearance();
