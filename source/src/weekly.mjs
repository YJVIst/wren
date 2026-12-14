const hour=3600;
export const ranges=new Map([[12,'12 小时'],[24,'24 小时'],[72,'3 天'],[120,'5 天'],[168,'7 天']]);
const metrics=[
 ['cpu','CPU 使用率','cpu','%'],['memory','内存使用率','memory','%'],
 ['disk','磁盘使用率','disk','%'],['latency','通讯延时','clock','ms'],
 ['download','下载速度','down','rate'],['upload','上传速度','up','rate'],
 ['read','磁盘读取','read','rate'],['write','磁盘写入','write','rate']
];
const paths={
 down:'M12 3v14m-5-5 5 5 5-5M5 21h14',up:'M12 17V3m-5 5 5-5 5 5M5 21h14',
 read:'M4 19h16v-4H4zM12 3v9m-4-4 4 4 4-4',write:'M4 19h16v-4H4zM12 12V3M8 7l4-4 4 4'
};
const two=n=>String(n).padStart(2,'0');
function local(at,mode='full'){
 const d=new Date(at*1000),date=(d.getMonth()+1)+'/'+d.getDate(),time=two(d.getHours())+':'+two(d.getMinutes());
 return mode==='date'?date:mode==='time'?time:date+' '+time;
}

// Each tuple is [mean, peak, valid sample count]. Never average hourly means
// without accounting for partial hours and metric-specific gaps.
export function windowRows(data,size){
 const start=Math.floor(data.asOf/hour)*hour-(size-1)*hour;
 const lookup=new Map(data.hours.map(h=>[h.at,h]));
 return Array.from({length:size},(_,i)=>lookup.get(start+i*hour)??{at:start+i*hour});
}
export function summarize(rows,key){
 let count=0,total=0,peak=null,hours=0,last=-1;
 rows.forEach((row,i)=>{
  const tuple=row[key];
  if(!tuple)return;
  const [v,high,n]=tuple;
  hours++;count+=n;total+=v*n;peak=Math.max(peak??0,high);last=i;
 });
 return {count,mean:count?total/count:null,peak,hours,last};
}
export function segments(rows,key){
 const lines=[];
 rows.forEach((row,i)=>{
  if(!row[key])return;
  if(!rows[i-1]?.[key])lines.push([]);
  lines.at(-1).push(i);
 });
 return lines;
}

export function renderWeek(root,data,selection,{el,svgEl,icon,formatBytes,rangeLabel,reload}){
 function button(cls,text){
  const b=el('button',cls,text);b.type='button';return b;
 }
 function metricIcon(name){
  if(!paths[name])return icon(name);
  const svg=svgEl('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.7,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'});
  svg.append(svgEl('path',{d:paths[name]}));return svg;
 }
 function format(value,unit){
  if(value===null||value===undefined)return '—';
  if(unit==='rate')return formatBytes(value)+'/s';
  return (value>0&&value<0.05?'<0.1':Number(value.toFixed(1)))+(unit==='ms'?' ms':'%');
 }
 const group=(cls,label)=>{
  const box=el('div',cls);box.setAttribute('role','group');box.setAttribute('aria-label',label);return box;
 };
 const periods=group('week-periods','历史时间范围'),overview=group('week-metrics','切换趋势指标');
 const chart=el('section','week-chart');
 const footer=el('div','week-footer'),fresh=button('week-refresh');
 fresh.setAttribute('aria-label','刷新历史数据');fresh.title='刷新历史数据';fresh.append(icon('refresh'));fresh.onclick=reload;
 const periodLabel=el('span');footer.append(periodLabel,fresh);
 const metricButtons=metrics.map(([key,label,name,unit])=>{
  const b=button('week-metric'),title=el('span'),value=el('strong');
  title.append(metricIcon(name),label);b.append(title,value);b.dataset.metric=key;
  b.onclick=()=>{selection.metric=key;paint();};
  overview.append(b);
  return {key,unit,label,b,value};
 });
 const periodButtons=Array.from(ranges,([size,text])=>{
  const b=button('',text);b.dataset.hours=size;b.onclick=()=>{selection.range=size;paint();};
  periods.append(b);return [b,size];
 });
 const caption=el('div','week-caption'),scope=el('span');
 caption.append(el('h3','','指标均值'),scope);
 root.replaceChildren(periods,chart,caption,overview,footer);
 function paint(){
  const {range,metric}=selection;
  const rows=windowRows(data,range);
  rangeLabel.textContent='近 '+ranges.get(range);
  periodLabel.textContent=local(rows[0].at)+' – '+local(data.asOf)+' · 本地时间';
  const info=metricButtons.find(m=>m.key===metric);
  for(const [b,size] of periodButtons)b.setAttribute('aria-pressed',String(size===range));
  for(const item of metricButtons){
   const value=summarize(rows,item.key);
   item.b.setAttribute('aria-pressed',String(item.key===metric));
   item.value.textContent=format(value.mean,item.unit);
  }
  const stat=summarize(rows,metric),fmt=value=>format(value,info.unit);
  scope.textContent='网络使用默认网卡';
  const header=el('div','week-title'),title=el('h3','',info.label);
  header.append(title,el('span','',stat.hours+' / '+range+' 小时有数据'));
  chart.replaceChildren(header);
  if(!stat.count){
   const empty=el('div','week-empty');empty.setAttribute('role','status');
   empty.append(icon('activity'),el('strong','','此时段暂无'+info.label+'数据'),el('span','',data.hours.length?'可切换时间范围或指标查看':'等待服务器上报后，历史数据会逐步积累'));
   chart.append(empty);return;
  }
  const legend=el('div','week-legend');
  for(const [label,value] of [['平均',stat.mean],['峰值',stat.peak]]){
   const tag=el('div');tag.append(el('span','',label),el('strong','',fmt(value)));legend.append(tag);
  }
  const plot=el('div','week-plot'),axis=el('div','week-axis'),readout=el('div','week-readout');
  const top=stat.peak>0?stat.peak:1;
  const svg=svgEl('svg',{viewBox:'0 0 600 140',preserveAspectRatio:'none','aria-hidden':'true'});
  const x=i=>i/(range-1),y=v=>1-v/top;
  const lines=segments(rows,metric);
  for(const col of [1,0]){
   const cls=col?'week-peak':'week-mean';
   for(const line of lines){
    const points=line.map(i=>(600*x(i)).toFixed(2)+','+(140*y(rows[i][metric][col])).toFixed(2));
    if(line.length===1){
     const i=line[0],dot=el('span','week-dot '+cls);
     dot.style.left=x(i)*100+'%';dot.style.top=y(rows[i][metric][col])*100+'%';plot.append(dot);continue;
    }
    if(!col){
     const area='M'+points.join(' L')+' L'+600*x(line.at(-1))+',140 L'+600*x(line[0])+',140 Z';
     svg.append(svgEl('path',{d:area,class:'week-fill'}));
    }
    svg.append(svgEl('polyline',{points:points.join(' '),class:cls,'vector-effect':'non-scaling-stroke'}));
   }
  }
  const cursor=el('span','week-cursor'),dot=el('span','week-dot week-mean');
  plot.append(svg,cursor,dot);
  if(stat.hours===1)plot.append(el('span','week-sparse','目前仅 1 个小时有数据'));
  for(const part of [0,1,2,3]){
   const index=Math.round(part*(range-1)/3);
   axis.append(el('span','',part===3?'当前':local(rows[index].at,range>24?'date':'time')));
  }
  plot.tabIndex=0;plot.setAttribute('role','slider');plot.setAttribute('aria-label',info.label+'逐小时数据');
  plot.setAttribute('aria-valuemin','1');plot.setAttribute('aria-valuemax',String(range));
  const time=el('strong'),avg=el('span'),peak=el('span');
  readout.append(time,avg,peak);
  let position;
  function point(index){
   index=Math.max(0,Math.min(index,range-1));
   if(index===position)return;
   position=index;
   const row=rows[index],values=row[metric];
   dot.hidden=!values;
   cursor.style.left=dot.style.left=x(index)*100+'%';
   if(values)dot.style.top=y(values[0])*100+'%';
   time.textContent=local(row.at);
   avg.textContent=values?'均值 '+fmt(values[0]):'暂无数据';
   peak.textContent=values?'峰值 '+fmt(values[1]):'';
   plot.setAttribute('aria-valuenow',String(index+1));
   plot.setAttribute('aria-valuetext',[time.textContent,avg.textContent,peak.textContent].join(' '));
  }
  function track(e){
   const box=plot.getBoundingClientRect();
   point(Math.round((e.clientX-box.left)/box.width*(range-1)));
  }
  plot.onpointerdown=e=>{plot.setPointerCapture(e.pointerId);track(e);};
  plot.onpointermove=e=>{if(e.pointerType==='mouse'||e.buttons)track(e);};
  plot.onkeydown=e=>{
   const step={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,Home:-range,End:range,PageUp:24,PageDown:-24}[e.key];
   if(step){e.preventDefault();point(position+step);}
  };
  point(stat.last);
  chart.append(legend,plot,axis,readout);
 }
 paint();
}
