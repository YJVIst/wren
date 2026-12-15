import {createPager} from "/assets/pagination-5891a2ed388d.js";
const emptyFilters=()=>({status:'all',query:'',group:null,provider:null,expiry:'all'});
export function reportedAddressRows(record){
 const ips=record.detectedIPs;
 if(ips)return [['出口 IPv4',ips.ipv4],['出口 IPv6',ips.ipv6]].filter(([,ip])=>ip);
 return record.detectedIP?[['上报 IP',record.detectedIP]]:[];
}
export function currentAddress(record){
 if(record.detectedIPs){
  const rows=reportedAddressRows(record);
  if(rows.length)return rows.map(([label,ip])=>label.slice(3)+' '+ip).join('\n');
 }
 return record.resolvedIPs?.length?record.resolvedIPs.join('、'):record.agentPeerIP||record.detectedIP||record.ip;
}
export function matchesServer(record,filters,at=Date.now()){
 const n=record.public,q=filters.query.trim().toLocaleLowerCase();
 if(q&&![n.name,record.ip,...(record.resolvedIPs||[]),record.detectedIPs?.ipv4,record.detectedIPs?.ipv6,record.detectedIP,record.agentPeerIP,n.group,record.providerName].some(s=>String(s||'').toLocaleLowerCase().includes(q)))return false;
 if(filters.group!==null&&(n.group||'')!==filters.group)return false;
 if(filters.provider!==null&&(record.providerName||'')!==filters.provider)return false;
 const expires=Date.parse(record.expiresAt),set=Number.isFinite(expires);
 if(filters.expiry==='unset'&&set)return false;
 if(filters.expiry==='expired'&&(!set||expires>at))return false;
 if(filters.expiry==='soon'&&(!set||expires<=at||expires>at+3*86400000))return false;
 if(filters.expiry==='valid'&&(!set||expires<=at+3*86400000))return false;
 return filters.status==='all'||(filters.status==='online')===Boolean(n.online);
}
export function duration(seconds){
 seconds=Math.max(0,Math.floor(Number(seconds)||0));
 if(seconds<60)return seconds+' 秒';
 if(seconds<3600)return Math.floor(seconds/60)+' 分钟';
 if(seconds<86400)return Math.floor(seconds/3600)+' 小时 '+Math.floor(seconds%3600/60)+' 分钟';
 return Math.floor(seconds/86400)+' 天 '+Math.floor(seconds%86400/3600)+' 小时';
}
const date=seconds=>seconds?new Date(seconds*1000).toLocaleString('zh-CN',{hour12:false}):'尚未收到上报';
// Move the source to the target's position in the complete order, including other pages.
export function movedOrder(ids,source,target){
 const from=ids.indexOf(source),to=ids.indexOf(target);
 if(from<0||to<0||from===to)return null;
 const next=ids.slice();
 next.splice(from,1);next.splice(to,0,source);
 return next;
}

// A row yields its place when the moving edge crosses its midpoint.
// Using the edge instead of the pointer keeps the threshold independent of
// where the row was grabbed, even with an expanded address list.
export function dropIndex(slots,source,dy){
 const {top,bottom}=slots[source];
 let next=source;
 if(dy>0){
  while(next+1<slots.length&&bottom+dy>=slots[next+1].middle)next++;
 }else{
  while(next>0&&top+dy<=slots[next-1].middle)next--;
 }
 return next;
}

// Measure the unmoved slots once. The lifted row and its neighbours move
// visually without changing the hit areas under the pointer.
function liftRow(row,grip,startX,startY){
 const body=row.parentElement,origin=body.getBoundingClientRect();
 // The grip can extend left of the first cell. Its full hit area can start a vertical drag.
 const gripLeft=Math.min(0,grip.getBoundingClientRect().left-origin.left);
 const slots=Array.from(body.rows,item=>{
  const rect=item.getBoundingClientRect();
  const top=rect.top-origin.top;
  return {item,top,bottom:top+rect.height,middle:top+rect.height/2,height:rect.height};
 });
 const source=row.sectionRowIndex,{height}=slots[source];
 let destination=source;
 body.classList.add('is-sorting');
 row.classList.add('is-dragging');
 function position(x,y){
  const bounds=body.getBoundingClientRect(),offset=y-bounds.top;
  const inside=x>=bounds.left+gripLeft&&x<bounds.right&&offset>=0&&offset<bounds.height&&y>=0&&y<innerHeight;
  // Bound both axes so the moving row cannot enlarge the page during auto-scroll.
  const dx=Math.max(-bounds.left,Math.min(document.documentElement.clientWidth-bounds.right,x-startX));
  const dy=Math.max(-slots[source].top,Math.min(bounds.height-slots[source].bottom,offset-(startY-origin.top)));
  const next=inside?dropIndex(slots,source,dy):source;
  if(next!==destination){
   slots[destination].item.classList.remove('drop-before','drop-after');
   destination=next;
   if(next!==source)slots[next].item.classList.add(next<source?'drop-before':'drop-after');
   slots.forEach(({item},i)=>{
    if(i===source)return;
    const shift=i<source&&i>=next?height:i>source&&i<=next?-height:0;
    item.style.transform=shift?'translateY('+shift+'px)':'';
   });
  }
  row.style.transform='translate3d('+dx+'px,'+dy+'px,0)';
  return next===source?null:slots[next].item;
 }
 function clear(){
  body.classList.remove('is-sorting');
  row.classList.remove('is-dragging');
  slots[destination].item.classList.remove('drop-before','drop-after');
  for(const {item} of slots)item.style.removeProperty('transform');
 }
 return {position,clear};
}

// Capture the pointer only on a sortable row. The grip reserves touch gestures,
// leaving the rest of a phone's screen available for normal scrolling.
export function createRowDrag({el,move}){
 let active=null,saving=false;
 function cancel(){active?.finish();}
 async function submit(row,target,place){
  saving=true;
  try{await move(row.dataset.id,target.dataset.id,place);}
  finally{saving=false;}
 }
 function bind(row,identity,record){
  const grip=el('button','drag-grip');
  grip.type='button';grip.title='拖动排序';
  grip.setAttribute('aria-label','拖动排序 '+record.public.name);
  grip.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
  identity.append(grip);
  grip.addEventListener('keydown',event=>{
   if(active||saving||!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key))return;
   event.preventDefault();
   const other=event.key==='ArrowUp'?row.previousElementSibling:row.nextElementSibling;
   if(other)submit(row,other);
  });
  row.addEventListener('pointerdown',event=>{
   if(active||saving||!event.isPrimary||event.button!==0)return;
   if(!grip.contains(event.target)&&(event.pointerType!=='mouse'||event.target.closest('button,summary,details,code,a,input')))return;
   const {pointerId,clientX:startX,clientY:startY}=event;
   const controller=new AbortController(),options={signal:controller.signal};
   let lifted=null,target=null,x=startX,y=startY,frame=0;
   function mark(){
    if(lifted)target=lifted.position(x,y);
   }
   function pan(){
    frame=0;
    if(!row.isConnected)return cancel();
    const step=y<52?-12:y>innerHeight-52?12:0;
    if(!step)return;
    const old=scrollY;
    window.scrollBy(0,step);
    if(old!==scrollY){mark();frame=requestAnimationFrame(pan);}
   }
   function finish(save=false){
    controller.abort();cancelAnimationFrame(frame);active=null;
    if(row.hasPointerCapture(pointerId))row.releasePointerCapture(pointerId);
    lifted?.clear();
    if(save&&target?.isConnected&&row.isConnected){
     // Close the gap immediately while the controller acknowledges the order.
     // The normal refresh reconciles the rows on success or a rejected save.
     const after=target.rowIndex>row.rowIndex;
     submit(row,target,()=>{
      target.parentElement.insertBefore(row,after?target.nextSibling:target);
     });
    }
   }
   row.setPointerCapture(pointerId);active={finish};
   row.addEventListener('pointermove',e=>{
    if(e.pointerId!==pointerId)return;
    x=e.clientX;y=e.clientY;
    if(!lifted){
     if(Math.hypot(x-startX,y-startY)<6)return;
     lifted=liftRow(row,grip,startX,startY);
    }
    mark();
    if(!frame)frame=requestAnimationFrame(pan);
   },options);
   row.addEventListener('pointerup',e=>{
    if(e.pointerId!==pointerId)return;
    x=e.clientX;y=e.clientY;mark();finish(true);
   },options);
   for(const type of ['pointercancel','lostpointercapture'])row.addEventListener(type,e=>{if(e.pointerId===pointerId)cancel();},options);
   window.addEventListener('scroll',mark,options);
   window.addEventListener('resize',cancel,options);
   window.addEventListener('blur',cancel,options);
   window.addEventListener('keydown',e=>{if(e.key==='Escape')cancel();},options);
  });
 }
 return {bind,cancel,get busy(){return !!active||saving;}};
}

// Preserve expanded addresses and keyboard focus when the board pushes an update.
export function updateInventory(container,next){
 const focused=document.activeElement;
 const focusId=container.contains(focused)&&focused.closest('tr')?.dataset.id;
 const label=element=>element.getAttribute('aria-label')||element.textContent;
 const expanded=new Set([...container.querySelectorAll('details[open]')].map(e=>e.closest('tr').dataset.id));
 let control;
 for(const row of next.querySelectorAll('tr[data-id]')){
  const detail=row.querySelector('details');
  if(detail&&expanded.has(row.dataset.id))detail.open=true;
  if(row.dataset.id===focusId)control=[...row.querySelectorAll('button,summary')].find(b=>label(b)===label(focused));
 }
 if(container.firstChild?.isEqualNode(next))return;
 container.replaceChildren(next);control?.focus({preventScroll:true});
}
export function createServerManagement({el,button,icon,getRecords,nodeTable,openEditor,drag}){
 const pager=createPager(el,()=>update(),50,'服务器管理');
 let filters=emptyFilters(),box=null,body=null,tabs=null,summary=null,controls={},dialog=null,detailId='';
 function select(label,key,options){
  const wrap=el('label','form-field'),s=el('select');s.setAttribute('aria-label',label);s.name='server-'+key;s.dataset.serverFilter=key;
  for(const [value,text]of options)s.append(new Option(text,value));
  s.value=key==='expiry'?filters[key]:JSON.stringify(filters[key]);s.onchange=()=>{filters[key]=key==='expiry'?s.value:JSON.parse(s.value);pager.reset();update();};controls[key]=s;wrap.append(s);return wrap;
 }
 function options(key,values,all,unset){
  const s=controls[key];if(!s)return;
  const entries=[[null,all],['',unset],...[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN')).map(v=>[v,v])];
  // Keep a chosen value visible if the last matching server is removed.
  if(filters[key]!==null&&!entries.some(([v])=>v===filters[key]))entries.push([filters[key],filters[key]+'（无服务器）']);
  if(JSON.stringify([...s.options].map(o=>[JSON.parse(o.value),o.text]))!==JSON.stringify(entries)){
   s.replaceChildren(...entries.map(([v,t])=>new Option(t,JSON.stringify(v))));s.value=JSON.stringify(filters[key]);
  }
 }
 function render(panel){
  box=el('section','glass admin-box inventory-box');const title=el('div','list-toolbar');
  title.append(button('添加服务器','primary-button',()=>openEditor(),'plus'));box.append(title);
  const fields=el('div','server-search-fields'),searchWrap=el('label','form-field server-search'),search=el('input');
  search.type='search';search.setAttribute('aria-label','搜索服务器');search.name='server-query';search.placeholder='搜索名称、IP 或分组';search.maxLength=160;search.value=filters.query;
  let composing=false;const changed=()=>{filters.query=search.value;pager.reset();update();};
  search.addEventListener('compositionstart',()=>composing=true);search.addEventListener('compositionend',()=>{composing=false;changed();});
  search.addEventListener('input',()=>{if(!composing)changed();});controls.query=search;searchWrap.append(icon('search'),search);
  const toggle=button('筛选','secondary-button inventory-toggle',()=>{
   const show=toggle.getAttribute('aria-expanded')!=='true';
   toggle.setAttribute('aria-expanded',String(show));fields.hidden=!show;
  },'chevron');
  const filtered=filters.group!==null||filters.provider!==null||filters.expiry!=='all';
  toggle.setAttribute('aria-expanded',String(filtered));fields.hidden=!filtered;
  controls.toggle=toggle;
  fields.append(select('分组','group',[]),select('供应商','provider',[]),select('到期状态','expiry',[['all','全部到期状态'],['soon','3 天内到期'],['expired','已到期'],['valid','3 天后到期'],['unset','未设置']]));
  const reset=button('重置','secondary-button server-filter-reset',()=>{filters=emptyFilters();pager.reset();search.value='';for(const key of ['group','provider','expiry'])controls[key].value=key==='expiry'?filters[key]:JSON.stringify(filters[key]);update();});
  fields.append(reset);tabs=el('div','list-tabs admin-server-filters');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','按服务器状态筛选');
  for(const [id,label] of [['all','全部'],['online','在线'],['offline','离线']]){
   const tab=button(label,'list-tab',()=>{filters.status=id;pager.reset();update();});tab.dataset.serverStatus=id;tab.append(el('span'));tabs.append(tab);
  }
  summary=el('p','server-filter-summary');summary.setAttribute('role','status');body=el('div','server-results');
  title.prepend(tabs,searchWrap,toggle);fields.append(summary);
  box.append(fields,body,pager.root);panel.append(box);update();
 }
 function update(){
  if(dialog?.open)drawDetail();
  if(!box?.isConnected)return;
  drag.cancel();
  const records=getRecords(),at=Date.now(),matched=records.filter(r=>matchesServer(r,{...filters,status:'all'},at)),rows=matched.filter(r=>matchesServer(r,filters,at)).sort((a,b)=>(a.public.order||0)-(b.public.order||0));
  options('group',records.map(r=>r.public.group),'全部分组','未分组');options('provider',records.map(r=>r.providerName),'全部供应商','未设置');
  for(const b of tabs.children){
   const id=b.dataset.serverStatus,count=matched.filter(r=>id==='all'||(id==='online')===Boolean(r.public.online)).length;
   b.classList.toggle('active',id===filters.status);b.setAttribute('aria-pressed',String(id===filters.status));b.querySelector('span').textContent=count;
  }
  const extras=Number(filters.group!==null)+Number(filters.provider!==null)+Number(filters.expiry!=='all');
  controls.toggle.lastChild.data=extras?'筛选 · '+extras:'筛选';
  const range=pager.range(rows.length);
  const ordering=Object.entries(filters).every(([k,v])=>v===emptyFilters()[k]);
  summary.textContent='显示 '+rows.length+' / '+records.length+' 台';
  updateInventory(body,nodeTable(false,rows.slice(range.start,range.end),{ordering:ordering&&range.end-range.start>1,emptyMessage:!records.length?'还没有服务器，添加第一台开始监控。':'没有符合筛选条件的服务器。'}));
 }
 function health(r){
  const wrap=el('div','server-health'),h=r.health||{},at=h.checkedAt||Date.now()/1000;
  const last=el('small','',h.lastReportAt?duration(at-h.lastReportAt)+'前上报':'暂无上报');last.title=date(h.lastReportAt);wrap.append(last);
  if(!r.public.online&&h.offlineSince)wrap.append(el('small','server-offline-duration','离线'+(h.offlineEstimated?'约 ':' ')+duration(at-h.offlineSince)));
  if(!r.public.online&&h.lastError&&h.lastErrorAt>=(h.offlineSince||0)-15)wrap.append(el('small','server-last-error',h.lastError));
  const diagnostics=button('排查','table-button',()=>openDetail(r.public.id));
  diagnostics.setAttribute('aria-label','排查连接 '+r.public.name);wrap.append(diagnostics);return wrap;
 }
 function openDetail(id){
  detailId=id;if(!dialog){
   dialog=el('dialog','node-dialog server-diagnostics');dialog.setAttribute('aria-label','连接排查信息');document.body.append(dialog);
   dialog.addEventListener('close',()=>{detailId='';dialog.replaceChildren();});
  }
  drawDetail();dialog.showModal();
 }
 function drawDetail(){
  const r=getRecords().find(r=>r.public.id===detailId);if(!r){dialog?.close();return;}
  const h=r.health||{},inner=el('div','dialog-inner'),title=el('div','admin-section-heading');
  title.append(el('h2','',r.public.name+' · 连接信息'),button('关闭','secondary-button',()=>dialog.close()));
  inner.append(title);const fields=el('dl','server-diagnostic-fields');
  for(const [label,value]of [
   ['当前状态',r.public.pending?'待接入':r.public.online?'在线':'离线'],['SSH 地址',(r.ip.includes(':')?'['+r.ip+']':r.ip)+':'+r.port],
   ...(r.resolvedIPs?[['解析 IP',r.resolvedIPs.join('、')||'等待域名解析']]:[]),['Agent 接入 IP',r.agentPeerIP||'待连接'],...(reportedAddressRows(r).length?reportedAddressRows(r):[['出口 IP','待上报']]),
   ['最后有效上报',date(h.lastReportAt)],['离线开始',h.offlineSince?date(h.offlineSince)+(h.offlineEstimated?'（依据上报超时估算）':''):'—'],
   ['最近通讯错误',h.lastError||'暂无记录'],['错误记录时间',h.lastErrorAt?date(h.lastErrorAt):'—'],
   ['Agent 版本',r.agentVersion||'待上报'],['最近部署',r.deployMessage||'暂无记录'],
   ['管理任务',r.management?.message||'暂无任务']
  ])fields.append(el('dt','',label),el('dd','',value));
  inner.append(fields,el('p','form-footnote','连接中断记录不能单独确定故障原因。请核对服务器电源、网络、时间、证书及 Agent 服务状态。'),
   el('p','form-footnote','在服务器控制台检查 Agent：'),el('pre','server-check-command','systemctl status vistart-probe-agent\njournalctl -u vistart-probe-agent -n 50 --no-pager'));
  const focused=dialog.contains(document.activeElement);dialog.replaceChildren(inner);if(focused)dialog.querySelector('button')?.focus({preventScroll:true});
 }
 function clear(){drag.cancel();filters=emptyFilters();pager.reset();dialog?.close();box=null;}
 return {render,update,health,clear};
}
