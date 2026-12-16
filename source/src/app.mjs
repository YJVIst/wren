import {boardFilter} from './board-filters.mjs';
import {subscribeBoard} from './board-stream.mjs';
import {alignChartTimeline,chartPlaybackDelayMs,chartWindowMs,historyPath,historyTransition,timedHistoryPath} from './board-history.mjs';
import {createPager} from './pagination.mjs';
import {refreshAppearance} from './appearance.mjs';
import {countryByCode,normalizedCountry} from './countries.mjs';
import {createNetworkUI,formatBytes} from './network.mjs';

const $=selector=>document.querySelector(selector);
const NS='http://www.w3.org/2000/svg';
const format=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2});
const nodes=[];
let admin=null;
const state={status:'all',country:'all',group:'all',query:'',sort:'default',step:0,dialogId:null};
const glyphs={book:['M5 4h13a1 1 0 0 1 1 1v15H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2','M4 17h15M8 7v6'],
 settings:['M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3z','M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'],
 terminal:['M3 4h18v16H3z','m7 9 3 3-3 3m6 0h4'],shield:['M12 3 4 6v6c0 4 5 8 8 9 3-1 8-5 8-9V6l-8-3z','m8 12 3 3 5-6'],
 plus:['M12 5v14M5 12h14'],edit:['m15 4 5 5-10 10-6 1 1-6L15 4z','m12 7 5 5'],trash:['M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7'],
 grid:['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],check:['m5 12 4 4L19 6'],logout:['M10 4H4v16h6M9 12h12m-4-4 4 4-4 4'],activity:['M3 12h4l3-8 4 16 3-8h4'],

 search:['M21 21l-4.4-4.4','M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0'],
 globe:['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0','M3 12h18','M12 3c4 4 4 14 0 18-4-4-4-14 0-18'],
 folder:['M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z','M3 10h18'],
 inbox:['m3 13 3-9h12l3 9v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z','M3 13h5l2 3h4l2-3h5'],
 alphabet:['M6 4v16m-3-3 3 3 3-3','m13 10 3-7 3 7m-5-2h4m-5 6h6l-6 7h6'],
 sort:['M8 4v16m-4-4 4 4 4-4','M15 5h6m-6 5h4m-4 5h2'],
 chevron:['m8 10 4 4 4-4'],arrow:['m9 6 6 6-6 6'],
 cpu:['M7 7h10v10H7z','M9 10h5v4H9z','M9 3v4m6-4v4M9 17v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4'],
 memory:['M4 7h16v10H4z','M7 10h3v3H7zM14 10h3v3h-3z','M7 17v3m5-3v3m5-3v3'],
 disk:['M5 5h14l3 10H2L5 5z','M2 15v5h20v-5','M17 17.5h1m-5 0h1'],
 swap:['M4 8h15m-4-4 4 4-4 4','M20 16H5m4-4-4 4 4 4'],
 clock:['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0','M12 7v5l3 2'],
 refresh:['M20 8a8 8 0 0 0-14-3L3 8','M3 3v5h5','M4 16a8 8 0 0 0 14 3l3-3','M21 21v-5h-5'],
 moon:['M20.8 13A9 9 0 0 1 11 3.2 9 9 0 1 0 20.8 13z'],
 sun:['M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0','M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5'],
 close:['m6 6 12 12M6 18 18 6'],server:['M4 3h16v7H4zM4 14h16v7H4z','M7 6.5h.1M7 17.5h.1M12 6.5h5M12 17.5h5']
};
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=String(text);return node;}
function svgEl(tag,attrs={}){const node=document.createElementNS(NS,tag);for(const [k,v]of Object.entries(attrs))node.setAttribute(k,String(v));return node;}
function icon(name){const s=svgEl('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.5,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'});for(const d of glyphs[name]??[])s.append(svgEl('path',{d}));return s;}
function flag(code){const country=countryByCode.get(normalizedCountry(code));if(!country)return icon('globe');const image=el('img','country-flag');image.src=country.flag;image.alt=country.name+'国旗';image.width=30;image.height=20;image.decoding='async';return image;}
const networkUI=createNetworkUI({el,icon});
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const percent=(used,total)=>finite(used)&&finite(total)&&total>0?Math.min(100,Math.max(0,used/total*100)):null;
const display=value=>finite(value)?format.format(value):'—';
const locationLabel=node=>node.country.endsWith(node.city)?node.country:node.country+' · '+node.city;
function diskTotal(node){return {total:node.disks.reduce((sum,d)=>sum+d.total,0),used:node.disks.every(d=>finite(d.used))?node.disks.reduce((sum,d)=>sum+d.used,0):null};}
function statusBadge(node){const badge=el('span','status-badge'+(node.online?'':' is-offline'));badge.append(el('i','status-dot '+(node.online?'online':'offline')),document.createTextNode(node.pending?'待接入':node.online?'在线':'离线'));return badge;}
function meter(value,label){if(!finite(value)){const missing=el('div','metric-meter offline-meter');missing.setAttribute('role','img');missing.setAttribute('aria-label',label+'暂无数据');return missing;}const m=el('meter','metric-meter'+(value>=85?' warning':''));m.min=0;m.max=100;m.value=value;m.setAttribute('aria-label',label);m.setAttribute('aria-valuetext',value.toFixed(1)+'%');return m;}
function boardResource(label,kind){
 const row=el('div','resource-block'),heading=el('div','metric-label'),ratio=el('span','resource-ratio');
 heading.append(icon(kind),document.createTextNode(label),ratio);
 const usage=el('div','resource-value'),value=document.createTextNode(''),total=el('span','resource-total');
 usage.append(el('span','sr-only','已用 / 总量 '),value,total);
 const track=el('div','board-meter'),bar=el('i');
 track.append(bar);
 row.append(heading,usage,track);
 return {row,bar,track,value,total,ratio,label};
}
function openButton(node,cls,text){const b=el('button',cls,text);b.type='button';b.dataset.node=node.id;b.setAttribute('aria-label',`查看 ${node.name} 详情`);b.addEventListener('click',()=>openDetail(node.id));return b;}
const environmentNames = new Map(Object.entries({
 physical:'物理机', unknown:'未识别', 'vm-other':'虚拟机（类型未知）', 'container-other':'容器（类型未知）',
 kvm:'KVM 虚拟机', qemu:'QEMU 虚拟机', vmware:'VMware 虚拟机', microsoft:'Hyper-V 虚拟机',
 oracle:'VirtualBox 虚拟机', xen:'Xen 虚拟机', bhyve:'bhyve 虚拟机', parallels:'Parallels 虚拟机',
 amazon:'Amazon EC2 虚拟机', google:'Google Compute Engine 虚拟机', apple:'Apple 虚拟机',
 docker:'Docker 容器', podman:'Podman 容器', lxc:'LXC 容器', 'lxc-libvirt':'LXC（libvirt）容器',
 openvz:'OpenVZ 容器', 'systemd-nspawn':'systemd-nspawn 容器', wsl:'WSL'
}));
function environmentLabel(id){
 return id ? environmentNames.get(id) ?? id : '未上报';
}
function coreCount(node){
 return (node.cores||'—')+' vCPU';
}
function specifications(node){
 const specs=el('div','node-specs'),hardware=el('p','hardware-row'),model=el('span','cpu-model',node.cpuModel);
 model.title=node.cpuModel;hardware.append(icon('cpu'),model,el('span','core-count',coreCount(node)));
 const system=el('p','node-system'),environment=el('span','node-environment');
 environment.append(el('span','sr-only','运行环境 '),el('span','environment-value',environmentLabel(node.virtualization)));
 system.append(icon('server'),el('span','sr-only','操作系统 '),el('span','system-value',node.system||'待上报'),environment);
 system.title=[node.system||'待上报',environmentLabel(node.virtualization)].join(' · ');
 specs.append(hardware,system);
 return specs;
}
const alertNames=new Map([['cpu','CPU'],['memory','内存'],['swap','Swap'],['disk','磁盘'],['processCpu','进程 CPU'],['processMemory','进程内存']]);
function alertBanner(){
 const bar=el('div','resource-warning'),mark=el('span','warning-mark','!');
 mark.setAttribute('aria-hidden','true');bar.hidden=true;bar.setAttribute('role','status');
 bar.append(mark,el('strong','','资源告警'),el('span','warning-summary'));return bar;
}
function showAlerts(bar,n,record){
 const kinds=n.online?n.resourceAlerts:null;
 if(!kinds?.length){bar.hidden=true;setText(bar.lastElementChild,'');return;}
 const labels=kinds.map(k=>alertNames.get(k)).filter(Boolean);
 const proc=record?.resourceDetails?.find(item=>item.pid);
 if(proc)labels.push(proc.name+' · PID '+proc.pid);
 setText(bar.lastElementChild,labels.join(' / '));bar.hidden=false;
}
function makeCard(node){
 const article=el('article','server-card'+(node.online?'':' is-offline'));
 article.dataset.id=node.id;article.setAttribute('aria-labelledby','title-'+node.id);
 const heading=el('div','card-heading'),flagWrap=el('span','flag-wrap');
 flagWrap.append(flag(node.code));
 const identity=el('div','node-identity'),title=el('h2','node-title');
 const name=openButton(node,'',node.name);
 name.title=node.name;title.id='title-'+node.id;title.append(name);
 const headline=el('div','node-headline'),location=el('p','node-location',locationLabel(node));
 headline.append(title,statusBadge(node));
 if(node.group||node.pinned){
  const group=(node.pinned?'置顶 · ':'')+(node.group||'未分组');
  location.append(el('span','node-group',group));
  location.title=locationLabel(node)+' · '+group;
 }else location.title=locationLabel(node);
 identity.append(headline,location);
 const badges=el('div','node-badges');badges.append(el('span','latency-badge'),icon('arrow'));
 heading.append(flagWrap,identity,badges);
 const content=el('div','card-metrics'),footer=el('div','card-footer');
 const up=el('span','uptime'),availability=el('span','report-rate');
 const uptime=node.online?'运行 '+node.uptime:node.pending?'等待首次上报':'最后上报 '+node.lastSeenMinutes+' 分钟前';
 up.append(icon('clock'),document.createTextNode(uptime));patchReportRate(availability,node);
 footer.append(up,availability);article.append(heading,alertBanner(),specifications(node),content,footer);
 patchLatencyBadge(article.querySelector('.latency-badge'),node);admin?.decorateCard(article,node);
 article.addEventListener('click',event=>{
  if(event.defaultPrevented||event.target.closest('button,a,select,option,input,textarea,label,[contenteditable]'))return;
  const selection=window.getSelection();
  if(selection&&!selection.isCollapsed&&article.contains(selection.anchorNode))return;
  openDetail(node.id);
 });
 return article;
}
function reportPercent(stats){
 if(!stats?.observedSeconds)return '—';
 const online=stats.observedSeconds-stats.offlineSeconds;
 if(online===0)return '0%';
 if(stats.offlineSeconds===0)return '100%';
 const rounded=(100*online/stats.observedSeconds).toFixed(2);
 return rounded==='100.00'?'>99.99%':rounded==='0.00'?'<0.01%':Number(rounded)+'%';
}
function patchReportRate(element,node){
 element.hidden=!!node.demo;
 setText(element,'总在线率 '+reportPercent(node.reportAvailability));
}
function observedDuration(seconds){
 if(seconds<60)return seconds+' 秒';
 const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60);
 if(hours>=24)return Math.floor(hours/24)+' 天 '+hours%24+' 小时 '+minutes+' 分钟';
 return hours?hours+' 小时 '+minutes+' 分钟':minutes+' 分钟';
}
function latencyReading(node){return node?.online&&finite(node.latencyMs)&&node.latencyMs>=0?Math.round(node.latencyMs)+' ms':'—';}
function patchLatencyBadge(badge,node){
 if(!badge)return;
 const value=latencyReading(node);
 if(badge.dataset.value===value)return;
 badge.dataset.value=value;
 badge.textContent='通讯 '+value;
 badge.title='Agent 与主控通过 WSS 实测的往返延时';
 badge.setAttribute('aria-label',value==='—'?'与主控的通讯延时暂无数据':'与主控的通讯延时：'+value);
 badge.classList.toggle('is-muted',value==='—');
}
const cardViews=new Map();
const visibleCards=new Set();
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const nearViewport=new IntersectionObserver(entries=>{
 for(const {target,isIntersecting} of entries){
  const view=cardViews.get(target.dataset.id);
  if(view?.card!==target)continue;
  if(isIntersecting){visibleCards.add(view);view.sampleAt=0;updateMetrics(view);}
  else{visibleCards.delete(view);view.motion?.cancel();view.motion=null;}
 }
});
function setText(element,value){if(element.textContent!==value)element.textContent=value;}
function patchCpuTemperature(element,node){
 const c=node.cpuTemperatureC;
 const available=node.online&&node.virtualization==='physical'&&finite(c)&&c>=-50&&c<=150;
 if(element.hidden===available)element.hidden=!available;
 setText(element,available?'温度 '+display(Math.round(c*10)/10)+'°C':'');
}
function stealAvailable(node){
 return node.online&&finite(node.cpuSteal)&&node.cpuSteal>=0&&node.cpuSteal<=100;
}
function buildMetrics(view){
 const {card,node}=view, content=card.querySelector('.card-metrics');
 const cpu=el('div','cpu-block'),amount=el('div'),value=el('div','cpu-value'),number=el('span');
 value.append(number);if(node.online)value.append(el('span','unit','%'));
 const label=el('div','cpu-readings'),temperature=el('span','cpu-temperature');
 const steal=el('span','cpu-steal');steal.title='vCPU 等待宿主机调度的时间占比';
 label.append(el('span','metric-label','CPU 使用率'),temperature,steal);
 amount.append(label,value);
 const chart=el('div',node.online?'sparkline live-chart':'sparkline-offline',node.online?'':'等待重新连接');
 const strip=el('div','chart-strip');if(node.online)chart.append(strip);cpu.append(amount,chart);
 const grid=el('div','resource-grid'),resources=[boardResource('内存','memory'),boardResource('磁盘','disk')];
 for(const resource of resources)grid.append(resource.row);
 const swapLabel=el('span','swap-label'),swapRow=el('div','memory-swap'),swap=el('span','swap-usage');
 swapLabel.append(icon('swap'),document.createTextNode('Swap'));swapRow.append(swapLabel,swap);
 resources[0].row.classList.add('memory-resource');resources[0].row.append(swapRow);
 const diskRow=el('div','disk-rates'),rates=createDiskReadings(true);
 diskRow.append(rates.readings);resources[1].row.append(diskRow);
 const net=networkUI.card();content.replaceChildren(cpu,grid,net.section);
 Object.assign(view,{number,value,temperature,steal,strip,chart,resources,swap,swapRow,rates,net});
}
function plotHistory(view,samples,motion,at,defaultPeriod){
 const previous=view.history||[];
 if(samples.length===previous.length&&samples.every((value,index)=>value===previous[index]))return;
 const elapsed=at-(view.chartAt??at),animation=view.motion;
 const remaining=animation&&view.duration?view.offset*Math.max(0,1-(animation.currentTime||0)/view.duration):0;
 const next=historyTransition(previous,samples,motion&&elapsed<5500,remaining);
 animation?.cancel();view.motion=null;
 view.history=next.history;view.chartAt=at;
 drawHistory(view,historyPath(next.points),samples.at(-1));
 if(next.offset){
  view.duration=elapsed>=600?Math.min(4500,elapsed):defaultPeriod;
  view.offset=next.offset;
  view.motion=view.strip.animate([{transform:'translateX('+next.offset+'%)'},{transform:'translateX(0)'}],{duration:view.duration,easing:'linear'});
 }
}
function drawHistory(view,path,latest){
 if(!view.paths){
  const svg=svgEl('svg',{viewBox:'0 0 112 42',preserveAspectRatio:'none','aria-hidden':'true'});
  view.paths={fill:svgEl('path',{class:'spark-fill'}),line:svgEl('path',{class:'spark-line'})};
  view.plot=svgEl('g',{class:'chart-plot'});view.plot.append(view.paths.fill,view.paths.line);
  svg.append(view.plot);view.strip.append(svg);
 }
 view.paths.line.setAttribute('d',path.line);view.paths.fill.setAttribute('d',path.fill);
 view.chart.classList.toggle('warning',latest>=85);
}
// Estimate the offset from controller time to the browser's monotonic timeline.
let chartOffset=null,latestBoardSample=null;
let chartTimelines=new Map();
function syncChartClock(list,now){
 let latest=-Infinity;
 for(const n of list){
  const stamp=n.sampleTimeline?.at(-1)?.at;
  if(n.online&&!n.demo&&Number.isFinite(stamp))latest=Math.max(latest,stamp);
 }
 if(!Number.isFinite(latest)||now===null)return;
 if(chartOffset===null||latest>chartOffset+now+30000||latest<latestBoardSample-30000){
  chartOffset=latest-now;chartTimelines=new Map();
 }
 // A new sample cannot be timestamped in the future, even if it came faster
 // than the initial snapshot. Late packets keep their original time spacing.
 chartOffset=Math.max(chartOffset,latest-now);
 latestBoardSample=latest;
 const active=new Set();
 for(const n of list){
  const timeline=n.sampleTimeline,last=timeline?.at(-1);
  if(!n.online||n.demo||!last)continue;
  active.add(n.id);
  const cached=chartTimelines.get(n.id);
  if(cached&&cached.sequence===n.sampleSequence&&cached.last===last.at)continue;
  const previous=cached&&cached.last<last.at&&cached.sequence<n.sampleSequence?cached.points:[];
  // Pace ordinary live reports from this node's own arrival clock. A second
  // node may consistently arrive later despite sharing controller timestamps.
  // Snapshots, gaps and catch-up batches retain their controller-time spacing.
  const regular=previous.length&&cached.sequence+1===n.sampleSequence&&!last.gap&&
   last.at-cached.last<=6000&&now-cached.received>=1000&&now-cached.received<=6000;
  const offset=regular?last.at-now:chartOffset;
  chartTimelines.set(n.id,{sequence:n.sampleSequence,last:last.at,received:now,
   points:alignChartTimeline(timeline,previous,offset)});
 }
 for(const id of chartTimelines.keys())if(!active.has(id))chartTimelines.delete(id);
}
function plotSampleHistory(view,samples,node,visible,motion,at,period){
 const timeline=chartTimelines.get(node.id)?.points??node.sampleTimeline,last=timeline?.at(-1);
 if(node.demo||!last){plotHistory(view,samples,motion,at,period);return;}
 const now=document.timeline.currentTime;
 const moving=visible&&!document.hidden&&!reducedMotion.matches&&chartOffset!==null&&now!==null;
 const same=view.sampleSequence===node.sampleSequence&&view.sampleTime===last.at;
 const running=view.motion?.playState==='running';
 const rebase=moving&&(!running||view.clock!==chartTimelines||now-view.started>=chartWindowMs);
 if(same&&moving===view.moving&&!rebase)return;

 if(!moving||rebase){
  view.motion?.cancel();view.motion=null;
  view.anchor=moving?now-chartPlaybackDelayMs:(last.displayAt??last.at);
 }
 view.strip.classList.add('timed-strip');
 drawHistory(view,timedHistoryPath(samples,timeline,view.anchor),samples.at(-1));
 if(rebase){
  // Keep the clip fixed. When rebasing the path, keep the exact time under
  // each pixel, including the first frame after returning to a visible chart.
  view.motion=view.plot.animate([{transform:'translateX(0%)'},{transform:'translateX(-200%)'}],
   {duration:2*chartWindowMs,easing:'linear',fill:'forwards'});
  view.motion.startTime=now;
  view.started=now;view.clock=chartTimelines;
 }
 view.moving=moving;view.sampleSequence=node.sampleSequence;view.sampleTime=last.at;
}
function updateMetrics(view){
 const n=view.node;
 if(!view.resources)buildMetrics(view);
 const at=performance.now(),motion=!!view.sampleAt&&at-view.sampleAt<2500&&n.online&&!reducedMotion.matches;
 const period=n.demo?1000:3000;
 view.sampleAt=at;
 const painted=view.lastPainted;
 if(!painted||painted.cpuTemperatureC!==n.cpuTemperatureC||painted.virtualization!==n.virtualization)
  patchCpuTemperature(view.temperature,n);
 if(!painted||n.cpuSteal!==painted.cpuSteal){
  view.steal.hidden=!stealAvailable(n);
  if(!view.steal.hidden)setText(view.steal,'Steal '+n.cpuSteal.toFixed(1)+'%');
 }
 if(!painted||n.cpu!==painted.cpu){
  setText(view.number,n.online&&finite(n.cpu)?n.cpu.toFixed(1):'—');
  view.value.classList.toggle('warning',n.cpu>=85);
 }
 if(n.online)plotSampleHistory(view,n.history,n,visibleCards.has(view),motion,at,period);
 if(!painted||painted.memory?.used!==n.memory?.used||painted.memory?.total!==n.memory?.total)
  patchResource(view.resources[0],n.memory,n.online,motion?period:0);
 const oldDisks=painted?.disks;
 if(!oldDisks||oldDisks.length!==n.disks.length||n.disks.some((disk,i)=>disk.used!==oldDisks[i].used||disk.total!==oldDisks[i].total))
  patchResource(view.resources[1],diskTotal(n),n.online,motion?period:0);
 if(!painted||painted.swap?.used!==n.swap?.used||painted.swap?.total!==n.swap?.total){
  setText(view.swap,n.online&&n.swap?display(n.swap.used)+' / '+display(n.swap.total)+' GiB':'暂无数据');
  const ratio=n.online?percent(n.swap?.used,n.swap?.total):null;
  view.swap.classList.toggle('swap-warning',ratio>=85);
  patchMeter(view.swapRow,ratio,'Swap 使用率',n.online&&n.swap?.total===0?'Swap 未启用':undefined);
 }
 view.rates.update(n);
 view.net.update(n);
 view.lastPainted=n;
}
function createDiskReadings(compact){
 const readings=el('span','disk-readings');
 const values=[];
 for(const [key,label] of [['read','读'],['write','写']]){
  const item=el('span','disk-'+key),value=el('span');
  item.append(label,value);readings.append(item);values.push(value);
 }
 return {readings,update(node){
  const latest=node.online?node.diskRateHistory?.at(-1):null;
  values.forEach((field,index)=>{
   const value=latest?.[index];
   setText(field,finite(value)&&value>=0?formatBytes(value,compact)+'/s':'—');
  });
 }};
}
function patchResource(r,values,online,duration){
 const used=online?values?.used:null,total=values?.total,ratio=percent(used,total),value=display(used);
 if(r.value.data!==value)r.value.data=value;
 setText(r.total,total>0?'/ '+display(total)+' GiB':'');
 setText(r.ratio,ratio!==null?ratio.toFixed(1)+'%':online?'未启用':'暂无数据');
 r.bar.style.transitionDuration=duration+'ms';r.bar.style.transform='scaleX('+((ratio||0)/100)+')';
 r.track.classList.toggle('warning',ratio>=85);
 if(ratio===null){
  r.track.setAttribute('role','img');
  r.track.setAttribute('aria-label',r.label+'使用率'+r.ratio.textContent);
  r.track.removeAttribute('aria-valuenow');
 }else{
  if(r.track.getAttribute('role')!=='meter'){
   r.track.setAttribute('role','meter');
   r.track.setAttribute('aria-label',r.label+'使用率');
  }
  r.track.setAttribute('aria-valuenow',ratio.toFixed(1));
 }
}
function sameCard(a,b){
 return a.id===b.id&&a.name===b.name&&a.group===b.group&&a.pinned===b.pinned&&a.country===b.country&&a.city===b.city&&
  a.code===b.code&&a.online===b.online&&a.pending===b.pending&&a.cpuModel===b.cpuModel&&a.cores===b.cores;
}
function stableListEntry(old,n){
 if(!old||!sameCard(old,n)||old.order!==n.order||old.arch!==n.arch)return false;
 if(!n.online)return true;
 if(state.sort==='cpu')return old.cpu===n.cpu;
 if(state.sort==='memory')return percent(old.memory.used,old.memory.total)===percent(n.memory.used,n.memory.total);
 return true;
}
function patchCard(view,n,record){
 if(n.resourceAlerts?.length||!view.warning.hidden)showAlerts(view.warning,n,record);
 if(record&&view.ip){
  setText(view.ip,record.currentIP);
  if(view.ip.parentElement.title!==record.ip)view.ip.parentElement.title=record.ip;
 }
 if(view.node===n)return;
 const old=view.node;view.node=n;
 patchReportRate(view.availability,n);
 if(old.system!==n.system)setText(view.system,n.system||'待上报');
 if(old.virtualization!==n.virtualization)setText(view.environment,environmentLabel(n.virtualization));
 if(old.system!==n.system||old.virtualization!==n.virtualization)view.system.parentElement.title=[n.system||'待上报',environmentLabel(n.virtualization)].join(' · ');
 if(old.latencyMs!==n.latencyMs)patchLatencyBadge(view.latency,n);
 if(old.uptime!==n.uptime||old.lastSeenMinutes!==n.lastSeenMinutes){
  const text=n.online?'运行 '+n.uptime:n.pending?'等待首次上报':'最后上报 '+n.lastSeenMinutes+' 分钟前';
  if(view.uptime.data!==text)view.uptime.data=text;
 }
 if(visibleCards.has(view))updateMetrics(view);
}
function adminRecords(){return admin?.isAdmin()?new Map(admin.getRecords().map(r=>[r.public.id,r])):null;}
let boardAdmin=false;
function syncCards(list){
 const grid=$('#server-grid'),wanted=new Set(list.map(n=>n.id));
 for(const [id,v] of cardViews)if(!wanted.has(id)){nearViewport.unobserve(v.card);visibleCards.delete(v);v.motion?.cancel();v.card.remove();cardViews.delete(id);}
 grid.classList.toggle('many-nodes',list.length>8);
 const isAdmin=!!admin?.isAdmin();
 const records=adminRecords();boardAdmin=!!isAdmin;
 let cursor=grid.firstElementChild;
 for(const [index,n] of list.entries()){
  const record=records?.get(n.id);
  let v=cardViews.get(n.id);
  if(!v||v.admin!==isAdmin||!sameCard(v.node,n)){
   const card=makeCard(n);
   if(v){if(cursor===v.card)cursor=card;nearViewport.unobserve(v.card);visibleCards.delete(v);v.motion?.cancel();v.card.replaceWith(card);}
   v={node:n,card,warning:card.querySelector('.resource-warning'),admin:isAdmin,environment:card.querySelector('.environment-value'),system:card.querySelector('.system-value'),latency:card.querySelector('.latency-badge'),availability:card.querySelector('.report-rate'),uptime:card.querySelector('.uptime').lastChild,ip:card.querySelector('.admin-ip-row code')};cardViews.set(n.id,v);
   // Paint the first two rows with their metrics before observing later updates.
   if(index<6)updateMetrics(v);
   nearViewport.observe(card);
  }
  if(v.card!==cursor)grid.insertBefore(v.card,cursor);
  cursor=v.card.nextElementSibling;
  patchCard(v,n,record);
 }
}
function filtered(){const q=state.query.normalize('NFKC').toLocaleLowerCase();const list=nodes.filter(n=>(state.status==='all'||(state.status==='online')===n.online)&&(state.country==='all'||n.country===state.country)&&(state.group==='all'||'g:'+(n.group||'')===state.group)&&(!q||[n.name,n.group,n.country,n.city,n.cpuModel,n.arch].join(' ').normalize('NFKC').toLocaleLowerCase().includes(q)));if(state.sort==='cpu')list.sort((a,b)=>(b.online?b.cpu:-1)-(a.online?a.cpu:-1));if(state.sort==='memory')list.sort((a,b)=>(b.online?percent(b.memory.used,b.memory.total):-1)-(a.online?percent(a.memory.used,a.memory.total):-1));if(state.sort==='name')list.sort((a,b)=>a.name.localeCompare(b.name));if(state.sort==='default')list.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||(a.order||0)-(b.order||0));return list;}
const boardPager=createPager(el,()=>{render();$('#server-grid').scrollIntoView({block:'start'});},60,'服务器看板');
$('#server-grid').after(boardPager.root);
function render(){
 const focused=document.activeElement,focusedId=focused?.dataset?.node,focusedClass=focused?.className;
 const list=filtered(),range=boardPager.range(list.length);
 syncCards(list.slice(range.start,range.end));
 const empty=!list.length&&!$('#server-grid').hasAttribute('aria-busy');
 $('#empty-state').hidden=!empty;$('#server-grid').hidden=empty;
 const filtering=!!state.query||state.country!=='all'||state.group!=='all'||state.status!=='all';
 $('.list-caption').classList.toggle('sr-only',!filtering||!list.length);
 $('#reset-board').hidden=!filtering||!list.length;
 setText($('#result-count'),filtering?'显示 '+list.length+' / '+nodes.length+' 台服务器':'全部 '+nodes.length+' 台服务器');
 $('#empty-description').textContent=state.query?'未找到与“'+state.query+'”匹配的节点。':'当前筛选条件下没有服务器。';
 for(const b of document.querySelectorAll('[data-status]')){
  const active=b.dataset.status===state.status;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));
 }
 if(focusedId&&!focused.isConnected){
  const restore=Array.from(document.querySelectorAll('[data-node]')).find(b=>b.dataset.node===focusedId&&b.className===focusedClass);
  restore?.focus({preventScroll:true});
 }
}
function applyTheme(theme){document.documentElement.dataset.theme=theme;$('#theme-toggle').setAttribute('aria-label',theme==='dark'?'切换到浅色主题':'切换到深色主题');$('#theme-toggle').replaceChildren(icon(theme==='dark'?'sun':'moon'));try{localStorage.setItem('vistart-probe-theme',theme);}catch{}}
let storedTheme;try{storedTheme=localStorage.getItem('vistart-probe-theme');}catch{}
applyTheme(['light','dark'].includes(storedTheme)?storedTheme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
$('#theme-toggle').addEventListener('click',()=>applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark'));
for(const [selector,name]of [['.search-icon','search'],['.empty-icon','search'],['#dialog-close','close']])$(selector).replaceChildren(icon(name));
for(const elem of document.querySelectorAll('.select-chevron'))elem.replaceChildren(icon('chevron'));
const codeByCountry=new Map(Array.from(countryByCode,([code,country])=>[country.name,code]));
function filterChanged(key){
 return value=>{state[key]=value;boardPager.reset();render();};
}
const countryFilter=boardFilter($('#country-filter'),value=>flag(codeByCountry.get(value)),filterChanged('country'));
const groupFilter=boardFilter($('#group-filter'),value=>icon(value==='all'?'grid':value==='g:'?'inbox':'folder'),filterChanged('group'));
const sortFilter=boardFilter($('#sort'),value=>icon(({cpu:'cpu',memory:'memory',name:'alphabet'})[value]||'sort'),filterChanged('sort'));
for(const button of document.querySelectorAll('[data-status]'))button.addEventListener('click',()=>{state.status=button.dataset.status;boardPager.reset();render();});
$('#search').addEventListener('input',event=>{state.query=event.target.value.trim().slice(0,100);boardPager.reset();render();});
function clearFilters(){
 state.query='';state.status='all';state.country='all';state.group='all';state.sort='default';
 $('#search').value='';countryFilter.sync(state.country);groupFilter.sync(state.group);sortFilter.sync(state.sort);
 boardPager.reset();render();$('#search').focus();
}
$('#clear-filters').addEventListener('click',clearFilters);
$('#reset-board').addEventListener('click',clearFilters);
function patchMeter(parent,value,label,missingLabel=label+'暂无数据'){
 let track=parent.querySelector('.metric-meter');
 if(!track||((track.tagName==='METER')!==finite(value))){
  const next=meter(value,label);if(track)track.replaceWith(next);else parent.append(next);track=next;
 }
 if(!finite(value)){track.setAttribute('aria-label',missingLabel);return;}
 if(track.value!==value){
  track.value=value;track.classList.toggle('warning',value>=85);track.setAttribute('aria-valuetext',value.toFixed(1)+'%');
 }
}
function detailUsageRow(className,showPercent=false){
 const item=el('li','detail-usage-item '+className),row=el('div','detail-usage-head'),name=el('strong');
 const values=el('span','detail-usage-values'),size=el('span'),usage=showPercent?el('span','detail-usage-percent'):null;
 values.append(size);if(usage)values.append(usage);row.append(name,values);item.append(row);
 function update(label,amount,online){
  if(name.textContent!==label){setText(name,label);item.querySelector('.metric-meter')?.remove();}
  const ratio=online?percent(amount?.used,amount?.total):null;
  setText(size,(online?display(amount?.used):'—')+' / '+display(amount?.total)+' GiB');
  if(usage)setText(usage,finite(ratio)?ratio.toFixed(1)+'%':'');
  patchMeter(item,ratio,label+'使用率');
 }
 return {item,update};
}
function coreUsageSection(){
 const section=el('section','detail-cores'),heading=el('div','section-heading'),list=el('ul','core-grid');
 heading.append(el('h3','','各 vCPU 使用率'));
 let samples=[],ids=[];
 const rows=[],pager=createPager(el,renderPage,24,'vCPU 使用率','核');
 section.hidden=true;
 section.append(heading,list,pager.root);
 function renderPage(){
  const {start,end}=pager.range(ids.length);
  while(rows.length>end-start)rows.pop().item.remove();
  for(let index=start;index<end;index++){
   const slot=index-start,id=ids[index],value=samples[id],label='vCPU '+id;
   let row=rows[slot];
   if(!row){
    const item=el('li','core-item'),head=el('div','core-reading'),name=el('span'),reading=el('strong'),bar=meter(value,label);
    head.append(name,reading);item.append(head,bar);list.append(item);
    row={item,name,reading,bar};rows.push(row);
   }
   setText(row.name,label);setText(row.reading,value.toFixed(1)+'%');
   if(row.bar.getAttribute('aria-label')!==label)row.bar.setAttribute('aria-label',label);
   if(row.bar.value!==value){
    row.bar.value=value;row.bar.classList.toggle('warning',value>=85);
    row.bar.setAttribute('aria-valuetext',value.toFixed(1)+'%');
   }
  }
 }
 return {section,update(node){
  const next=node.online&&Array.isArray(node.cpuCores)?node.cpuCores:[];
  if(next.length===samples.length&&next.every((v,i)=>v===samples[i]))return;
  samples=next;ids=[];
  samples.forEach((value,id)=>{if(finite(value)&&value>=0&&value<=100)ids.push(id);});
  section.hidden=ids.length===0;
  renderPage();
 }};
}
let weeklyStyle;
function detailModes(id,live,history){
 const group=el('div','detail-modes'),realtime=el('button','','实时'),week=el('button');
 group.setAttribute('role','group');group.setAttribute('aria-label','详情视图');
 const rangeLabel=el('span','','近 7 天');
 week.append(icon('clock'),rangeLabel);group.append(realtime,week);$('#dialog-close').before(group);
 let controller;
 const selection={range:168,metric:'cpu'};
 function switchMode(active){
  live.hidden=active;history.hidden=!active;
  realtime.setAttribute('aria-pressed',String(!active));week.setAttribute('aria-pressed',String(active));
  $('#node-dialog').scrollTop=0;
 }
 function cancel(){controller?.abort();}
 async function load(){
  cancel();
  switchMode(true);
  controller=new AbortController();
  const request=controller,{signal}=request;
  const timeout=setTimeout(()=>request.abort('timeout'),12000);
  const message=el('p','weekly-message','正在获取历史数据…');message.setAttribute('role','status');
  history.replaceChildren(message);
  const audience=admin?.isAdmin()?'admin':'public';
  try{
   weeklyStyle??=loadStyle('./weekly.css').catch(e=>{weeklyStyle=null;throw e;});
   const [{renderWeek},data]=await Promise.all([
    import('./weekly.mjs'),
    fetch('/api/'+audience+'/history/'+encodeURIComponent(id),{signal,credentials:'same-origin',cache:'no-store'})
      .then(r=>{if(!r.ok)throw Error('history');return r.json();}),
    weeklyStyle
   ]);
   if(signal.aborted)throw signal.reason;
   if(data?.nodeId!==id||!Array.isArray(data.hours)||!Number.isSafeInteger(data.asOf))throw Error('history');
   renderWeek(history,data,selection,{el,svgEl,icon,formatBytes,rangeLabel,reload:load});
  }catch{
   if(signal.aborted&&signal.reason!=='timeout')return;
   message.textContent='历史数据暂时无法加载。';
   const retry=el('button','weekly-retry','重新加载');retry.onclick=load;message.append(retry);
  }finally{clearTimeout(timeout);}
 }
 realtime.onclick=()=>{cancel();switchMode(false);};
 week.onclick=()=>{if(history.hidden)load();};
 switchMode(false);
 return ()=>{cancel();group.remove();history.replaceChildren();};
}
let detailView=null;
function createDetail(node){
 const root=$('#dialog-content'),heading=el('div','dialog-header'),flagWrap=el('span','flag-wrap');
 const titles=el('div'),title=el('h2'),location=el('p','node-location'),badge=statusBadge(node);
 title.id='dialog-title';titles.append(title,location);heading.append(flagWrap,titles,badge);
 const hardware=el('div','detail-hardware'),fields=[];
 for(const label of ['CPU 型号','核心 / 架构','操作系统','运行环境','主控通讯延时','运行时间']){
  const block=el('dl'),field=el('dd');block.append(el('dt','',label),field);
  if(label==='主控通讯延时')block.dataset.metric='latency';
  hardware.append(block);fields.push(field);
 }
 const chart=el('section','detail-chart'),chartHeader=el('div','section-heading'),reading=el('span');
 const readings=el('span','cpu-readings'),temperature=el('span','cpu-temperature');
 readings.append(reading,temperature);chartHeader.append(el('h3','','CPU 使用率'),readings);
 const viewport=el('div','live-chart'),strip=el('div','chart-strip'),graph={chart:viewport,strip};
 viewport.setAttribute('role','img');viewport.append(strip);
 const axis=el('div','chart-axis');axis.append(el('span','','最近 2 分钟'),el('span','','现在'));chart.append(chartHeader,viewport,axis);
 const perCore=coreUsageSection();
 const stealChart=el('section','detail-chart steal-chart'),stealHeader=el('div','section-heading'),stealValue=el('span');
 stealHeader.append(el('h3','','Steal · 宿主机调度等待'),stealValue);
 const stealViewport=el('div','live-chart'),stealStrip=el('div','chart-strip'),stealGraph={chart:stealViewport,strip:stealStrip};
 stealViewport.setAttribute('role','img');stealViewport.append(stealStrip);
 stealChart.append(stealHeader,stealViewport,axis.cloneNode(true));
 const notice=el('p','dialog-notice'),resources=el('section','detail-memory'),memoryHeader=el('div','section-heading');
 memoryHeader.append(el('h3','','内存'),el('span','','已用 / 总量'));
 const memoryList=el('ul','detail-usage-list detail-resource-row');
 const memory=detailUsageRow('memory-item',true),swap=detailUsageRow('swap-item',true);
 memoryList.append(memory.item,swap.item);resources.append(memoryHeader,memoryList);
 const disks=el('section'),diskHeader=el('div','section-heading'),count=el('span'),list=el('ul','detail-usage-list disk-list'),rows=[];
 diskHeader.append(el('h3','','磁盘'),count);disks.append(diskHeader,list);
 const diskRow=el('div','detail-usage-head disk-rate-detail'),rates=createDiskReadings(false);
 diskRow.append(el('strong','','读写速度'),rates.readings);disks.append(diskRow);
 const network=networkUI.detail(n=>cardViews.get(n.id)?.net?.update(n));
 const reporting=el('section','report-detail'),reportHeading=el('div','section-heading');
 const percentage=el('span'),reportFields=[];
 reportHeading.append(el('h3','','总在线率'),percentage);reporting.append(reportHeading);
 const reportGrid=el('div','detail-hardware');
 for(const label of ['累计在线','累计离线','断线次数','最近断线']){
  const row=el('dl'),value=el('dd');row.append(el('dt','',label),value);reportGrid.append(row);reportFields.push(value);
 }
 reporting.append(reportGrid);
 const live=el('div','detail-live'),history=el('section','weekly');
 history.hidden=true;history.setAttribute('aria-label','历史监控');
 const warning=alertBanner();
 live.append(warning,hardware,reporting,chart,perCore.section,stealChart,notice,resources,disks,network.section);
 root.replaceChildren(heading,live,history);
 const destroyModes=node.demo?null:detailModes(node.id,live,history);
 const updateAdmin=admin?.decorateDetail(live,node);
 let previous;
 function update(n){
  if(!previous||previous.code!==n.code)flagWrap.replaceChildren(flag(n.code));
  setText(title,n.name);setText(location,locationLabel(n));
  if(!previous||previous.online!==n.online||previous.pending!==n.pending){
   badge.classList.toggle('is-offline',!n.online);badge.firstChild.className='status-dot '+(n.online?'online':'offline');
   badge.lastChild.data=n.pending?'待接入':n.online?'在线':'离线';
   chart.hidden=!n.online;notice.hidden=n.online;
  }
  const hardwareValues=[n.cpuModel,coreCount(n)+' · '+n.arch,n.system,environmentLabel(n.virtualization),latencyReading(n),n.online?n.uptime:'离线 · 等待上报'];
  fields.forEach((field,i)=>setText(field,hardwareValues[i]));
  reporting.hidden=!!n.demo;
  const stats=n.reportAvailability;
  setText(percentage,reportPercent(stats));
  const reportValues=stats?[observedDuration(stats.observedSeconds-stats.offlineSeconds),observedDuration(stats.offlineSeconds),stats.disconnects+' 次',stats.lastDisconnect?new Date(stats.lastDisconnect*1000).toLocaleString('zh-CN',{hour12:false}):'暂无记录']:['等待观测','—','—','—'];
  reportFields.forEach((field,index)=>setText(field,reportValues[index]));
  showAlerts(warning,n);
  patchCpuTemperature(temperature,n);
  if(n.online){
   const cpu=finite(n.cpu)?n.cpu.toFixed(1)+'%':'—';
   setText(reading,cpu+(n.demo?' · 演示趋势':' · 实时采样'));
   const label=(n.demo?'CPU 使用率演示曲线，当前 ':'CPU 使用率曲线，当前 ')+cpu;
   if(viewport.getAttribute('aria-label')!==label)viewport.setAttribute('aria-label',label);
   plotSampleHistory(graph,n.history,n,true,previous?.online&&!reducedMotion.matches,performance.now(),n.demo?1000:3000);
   setText(axis.lastElementChild,graph.moving&&!n.demo?'约 3 秒前':'现在');
  }else{
   graph.motion?.cancel();graph.motion=null;graph.history=null;
   setText(notice,'最后一次上报于 '+n.lastSeenMinutes+' 分钟前。节点离线后暂停显示使用率，避免将过期数据作为当前状态。');
  }
  perCore.update(n);
  stealChart.hidden=!stealAvailable(n);
  if(!stealChart.hidden){
   const value=n.cpuSteal.toFixed(1)+'%';
   setText(stealValue,value);stealViewport.setAttribute('aria-label','Steal 趋势，当前 '+value);
   plotHistory(stealGraph,n.stealHistory??[n.cpuSteal],previous?.online&&!reducedMotion.matches,performance.now(),3000);
  }else{
   stealGraph.motion?.cancel();stealGraph.motion=null;stealGraph.history=null;
  }
  memory.update('物理内存',n.memory,n.online);
  swap.update('Swap',n.swap,n.online);
  setText(count,n.disks.length+' 个卷 · 容量单位 GiB');
  while(rows.length>n.disks.length)rows.pop().item.remove();
  n.disks.forEach((disk,i)=>{
   if(!rows[i]){const view=detailUsageRow('disk-item');rows.push(view);list.append(view.item);}
   rows[i].update(disk.name,disk,n.online);
  });
  rates.update(n);
  network.update(n);updateAdmin?.();previous=n;
 }
 return {id:node.id,update,destroy:()=>{destroyModes?.();graph.motion?.cancel();stealGraph.motion?.cancel();}};
}
function showDetail(node){
 if(detailView?.id!==node.id){detailView?.destroy();detailView=createDetail(node);}
 detailView.update(node);
}
let dialogTrigger=null;
function openDetail(id){const node=nodes.find(n=>n.id===id);if(!node)return;dialogTrigger=id;state.dialogId=id;showDetail(node);$('#node-dialog').showModal();$('#dialog-close').focus();}
$('#dialog-close').addEventListener('click',()=>$('#node-dialog').close());
$('#node-dialog').addEventListener('close',()=>{detailView?.destroy();detailView=null;state.dialogId=null;if(dialogTrigger){const card=Array.from(document.querySelectorAll('.server-card')).find(c=>c.dataset.id===dialogTrigger);card?.querySelector('.node-title button')?.focus({preventScroll:true});dialogTrigger=null;}});
$('#node-dialog').addEventListener('keydown',event=>{if(event.key!=='Tab')return;const controls=Array.from(event.currentTarget.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter(e=>e.getClientRects().length>0);const first=controls[0],last=controls.at(-1);if(!first){event.preventDefault();event.currentTarget.focus();return;}if(controls.length===1||(event.shiftKey&&document.activeElement===first)||(!event.shiftKey&&document.activeElement===last)){event.preventDefault();(event.shiftKey?last:first).focus();}});
$('#node-dialog').addEventListener('click',event=>{if(event.target!==$('#node-dialog'))return;const rect=event.target.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)event.target.close();});
document.addEventListener('keydown',event=>{if(event.key==='/'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!$('#node-dialog').open&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)){event.preventDefault();$('#search').focus();}});
let appliedSiteName='';
function applySite(site){
 const name=typeof site?.name==='string'&&site.name.trim()?site.name:'服务器监控';
 if(name===appliedSiteName)return;appliedSiteName=name;
 for(const element of document.querySelectorAll('[data-site-name]'))element.textContent=name;
 const brand=$('.brand');brand.setAttribute('aria-label',name+' 首页');brand.title=name;
 document.title='服务器状态 · '+name;
 document.querySelector('meta[name="description"]').content=name+' 服务器状态看板。查看节点所在地区、CPU、内存、Swap、磁盘与网络流量。';
}
function finishInitialBoard(){
 const grid=$('#server-grid');
 if(!grid.hasAttribute('aria-busy'))return;
 grid.removeAttribute('aria-busy');
 $('.footer').hidden=false;
}
function applyData(list,site,preview,themeRevision){
 syncChartClock(list,document.timeline.currentTime);
 finishInitialBoard();
 refreshAppearance(themeRevision);
 applySite(site);
 const oldById=list.some(n=>n.demo)?new Map(nodes.map(n=>[n.id,n])):null;
 let layoutUnchanged=nodes.length>0&&nodes.length===list.length&&boardAdmin===!!admin?.isAdmin();
 state.step++;
 nodes.splice(0,nodes.length,...list.map((n,index)=>{
  const c=countryByCode.get(normalizedCountry(n.code));if(c&&n.country!==c.name)n={...n,country:c.name};
  const old=oldById?.get(n.id);
  if(n.demo&&n.online&&old?.demo&&finite(n.cpu)){
   n={...n};
   n.cpu=Math.round(Math.max(0,Math.min(100,n.cpu+Math.sin(state.step*.7+index)*2.1))*10)/10;
   n.history=[...old.history.slice(-39),n.cpu];
  }
  if(layoutUnchanged&&!stableListEntry(nodes[index],n))layoutUnchanged=false;
  return n;
 }));
 if(!layoutUnchanged){
  const online=nodes.filter(n=>n.online).length,offline=nodes.length-online;
  setText($('#node-total'),String(nodes.length));setText($('#online-total'),String(online));setText($('#offline-total'),String(offline));
  const countries=[...new Set(nodes.map(n=>n.country))],groups=[...new Set(nodes.map(n=>n.group||''))].sort();
  if(!countries.includes(state.country))state.country='all';
  if(!groups.some(g=>'g:'+g===state.group))state.group='all';
  countryFilter.update(countries,'',state.country);groupFilter.update(groups,'g:',state.group);
 }
 const mixed=preview&&list.some(n=>!n.demo);
 const label=mixed?'实时与演示节点':preview?'界面预览':'实时监控';
 if($('.demo-label').textContent!==label){
  $('.demo-label').classList.toggle('live',!preview||mixed);
  $('.demo-label').replaceChildren(el('span'),document.createTextNode(label));
  $('.footer>span').replaceChildren(el('span','footer-dot'),document.createTextNode(mixed?'真实节点由 Agent 上报，演示节点使用模拟数据':preview?'演示数据 · 尚未接入 Agent':'监测数据由 Agent 实时上报'));
 }
 if(!$('#main-content').hidden){
  if(layoutUnchanged){
   const records=adminRecords();
   for(const n of nodes){const view=cardViews.get(n.id);if(view)patchCard(view,n,records?.get(n.id));}
  }else render();
 }
 if(state.dialogId){
  const current=nodes.find(node=>node.id===state.dialogId);
  if(current)showDetail(current);else $('#node-dialog').close();
 }
}
const hooks={el,icon,flag,reconnectBoard:restartBoard,setData:applyData,setSite:applySite,onBoardOpen:render,onLogout:()=>{restartBoard();$('#node-dialog').close();$('#dialog-content').replaceChildren();nodes.splice(0);render();},onLoadError:(message,denied)=>{finishInitialBoard();if(!denied&&nodes.length){setText($('.demo-label'),'重新连接中');return;}$('#node-dialog').close();$('#dialog-content').replaceChildren();nodes.splice(0);syncCards([]);boardPager.root.hidden=true;$('.list-caption').classList.add('sr-only');$('#reset-board').hidden=true;$('#server-grid').hidden=true;$('#empty-state').hidden=false;$('#empty-description').textContent=message;$('.demo-label').textContent='连接中断';}};
let session, sessionRead, adminLoad, publicRead, retryAt=0;
function readSession(){
 if(!sessionRead){
  sessionRead=fetch('/api/session',{credentials:'same-origin',signal:AbortSignal.timeout(8000)})
   .then(async response=>{if(!response.ok)throw Error('无法读取登录状态');return response.json();})
   .finally(()=>{sessionRead=null;});
 }
 return sessionRead;
}
function loadAdmin(){
 if(!adminLoad){
  adminLoad=Promise.all([import('./admin.mjs'),loadAdminStyle()]).then(([module])=>{
   publicRead?.abort();
   admin=module.initAdmin(hooks,session);
   return admin;
  }).catch(error=>{adminLoad=null;throw error;});
 }
 return adminLoad;
}
function loadAdminStyle(){return loadStyle('./admin-style.css');}
function loadStyle(href){
 const link=document.createElement('link');link.rel='stylesheet';link.href=href;
 return new Promise((resolve,reject)=>{
  link.onload=resolve;link.onerror=()=>{link.remove();reject(Error('样式加载失败'));};
  document.head.append(link);
 });
}
async function openEntry(){
 try{
  session??=await readSession();
  const panel=await loadAdmin();
  panel.openEntry();
 }catch(error){hooks.onLoadError(error.message);}
}
$('#admin-entry').replaceChildren(icon('settings'));
$('#admin-entry').addEventListener('click',openEntry);
const restoreSession=!!$('#initial-board-session');
async function refreshBoard(){
 if(!session&&restoreSession){
  try{session=await readSession();}catch(error){hooks.onLoadError(error.message);return;}
 }
 if(session?.authenticated&&!admin){
  try{await loadAdmin();}catch(error){hooks.onLoadError(error.message);return;}
 }
 if(admin)return admin.refresh(true);
 if(publicRead||Date.now()<retryAt)return;
 const read=new AbortController();publicRead=read;
 const timer=setTimeout(()=>read.abort('timeout'),8000);
 try{
  const response=await fetch('/api/public/nodes',{credentials:'same-origin',signal:read.signal,priority:$('#server-grid').hasAttribute('aria-busy')?'auto':'low'});
  const data=await response.json();
  if(read.signal.aborted||admin)return;
  if(!response.ok){
   if(response.status===429)retryAt=Date.now()+1000*Math.min(60,Math.max(1,Number(response.headers.get('Retry-After'))||60));
   hooks.onLoadError(data.error||'读取监控数据失败',[401,403].includes(response.status));return;
  }
  applyData(data.nodes,data.site,data.preview,data.themeRevision);
 }catch(error){
  if(!admin&&(!read.signal.aborted||read.signal.reason==='timeout'))hooks.onLoadError('实时数据读取失败');
 }finally{clearTimeout(timer);publicRead=null;}
}
if(new URLSearchParams(location.search).get('login')==='1'){
 history.replaceState(null,'',location.pathname);void openEntry();
}
let feedGeneration=0,closeFeed,feedTimer,pageInactive=false;
function stopBoard(){
 feedGeneration++;clearTimeout(feedTimer);closeFeed?.();closeFeed=null;
 publicRead?.abort();admin?.cancelBoardRead();
}
function restartBoard(){
 stopBoard();
 if(document.hidden||pageInactive)return;
 const generation=feedGeneration;
 feedTimer=setTimeout(()=>connectBoard(generation),0);
}
async function connectBoard(generation){
 const current=()=>generation===feedGeneration&&!document.hidden&&!pageInactive;
 function retryWithHttp(message){
  if(!current())return;
  // A failed WebSocket handshake does not mean the initial snapshot failed.
  // Keep loading until HTTP returns genuine data, denial or a read error.
  if(!$('#server-grid').hasAttribute('aria-busy'))hooks.onLoadError(message);
  void fallback();
 }
 async function fallback(){
  if(!current())return;
  // Poll temporarily for older controllers and proxies that buffer streams.
  for(let i=0;i<5&&current();i++){
   await refreshBoard();
   if(!current())return;
   if(i<4)await new Promise(resolve=>setTimeout(resolve,3000));
  }
  if(current())feedTimer=setTimeout(()=>connectBoard(generation),3000);
 }
 try{
  if(!session&&restoreSession)session=await readSession();
  if(session?.authenticated&&!admin)await loadAdmin();
  if(!current())return;
  const privileged=!!admin?.isAdmin();
  closeFeed=subscribeBoard(privileged,{
   onData:data=>{
    if(!current()||privileged!==!!admin?.isAdmin())return;
    if(admin)admin.receiveBoard(data,privileged);
    else applyData(data.nodes,data.site,data.preview,data.themeRevision);
   },
   onDenied:({status,error})=>{
    if(!current())return;
    if(status===401&&privileged){admin.expireSession();return;}
    hooks.onLoadError(error,status===401||status===403);void fallback();
   },
   onFailure:()=>retryWithHttp('实时推送已中断，正在重新连接')
  });
 }catch(error){retryWithHttp(error.message);}
}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){chartOffset=null;latestBoardSample=null;chartTimelines=new Map();}
 for(const view of visibleCards){view.sampleAt=0;view.motion?.cancel();view.motion=null;}
 restartBoard();
});
window.addEventListener('pagehide',()=>{pageInactive=true;stopBoard();});
window.addEventListener('pageshow',event=>{if(event.persisted){pageInactive=false;restartBoard();}});
restartBoard();
