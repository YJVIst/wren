const byteFormats=[0,2].map(maximumFractionDigits=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits}));
export function formatBytes(value,compact=false){
 if(typeof value!=='number'||!Number.isFinite(value)||value<0)return '—';
 const units=['B','KiB','MiB','GiB','TiB','PiB'];let i=0;
 while(value>=1024&&i<units.length-1){value/=1024;i++;}
 if(compact){
  const rounded=Number(value.toFixed(value<10?1:0));
  if(rounded===1024&&i+1<units.length)return '1 '+units[i+1];
  return rounded+' '+units[i];
 }
 return byteFormats[i?1:0].format(value)+' '+units[i];
}
const counters=[
 ['tcp','TCP','节点 TCP 连接数（ESTABLISHED 和 CLOSE_WAIT）'],
 ['udp','UDP','节点正在使用的 UDP 套接字数（含 IPv4 和 IPv6）'],
 ['processes','进程','Agent 可见的进程数，不重复计算线程']
];
export function counterText(node,key){
 const value=node.systemCounts?.[key];
 return node.online&&Number.isSafeInteger(value)&&value>=0?String(value):'—';
}

// Keep only manual overrides. Otherwise follow the current default route.
export function createInterfaceChoices(){
 const choices=new Map();
 return {
  choose(id,interfaces,name){
   // IPv4 and IPv6 may have different default interfaces.
   if(name===interfaces.find(n=>n.default)?.name)choices.delete(id);
   else choices.set(id,name);
  },
  current(id,interfaces){
   const name=choices.get(id);
   if(name!==undefined){
    const chosen=interfaces.find(n=>n.name===name);
    if(chosen)return chosen;
    choices.delete(id);
   }
   return interfaces.find(n=>n.default)??interfaces[0];
  }
 };
}
export function createNetworkUI({el,icon}){
 const choices=createInterfaceChoices();
 const stateName={up:'已连接',down:'未连接',unknown:'可用',dormant:'休眠',lowerlayerdown:'链路断开',notpresent:'未就绪',testing:'检测中'};
 const put=(field,value)=>{if(field.textContent!==value)field.textContent=value;};

 function view(detail,onSelect){
  const section=el('section',detail?'detail-network':'network-block');
  const box=detail?el('article','network-interface'):section;
  const heading=el('div',detail?'network-interface-heading':'network-heading');
  const select=el('select','network-selector'),empty=el('span','network-empty','暂无网卡数据');
  let status,tags,virtual,state;
  if(detail){
   const title=el('div','section-heading');
   status=el('span');title.append(el('h3','','网卡流量'),status);
   section.append(title,box);
   tags=el('span','network-interface-tags');
   virtual=el('span','','虚拟网卡');state=el('span');tags.append(virtual,state);
   heading.append(select,tags,empty);
  }else{
   const label=el('span','metric-label');label.append(icon('globe'),'网络');
   heading.append(label,select,empty);
  }
  section.setAttribute('aria-label','网卡流量与节点统计');
  const metrics=el('div','network-values compact'),fields=[];
  for(const [label,key] of [['↓ 下载','rx'],['↑ 上传','tx']]){
   const row=el('div','network-direction');
   for(const rate of [true,false]){
    const pair=el('dl',rate?'network-rate':'network-total'),value=el('dd');
    pair.append(el('dt','',rate?label:'累计'),value);row.append(pair);
    fields.push({key:key+(rate?'_rate':'_bytes'),rate,value});
   }
   metrics.append(row);
  }
  const counts=el('dl','system-counts');
  counts.setAttribute('aria-label','节点统计');
  const countFields=counters.map(([key,label,hint])=>{
   const group=el('div'),term=el('dt','',label),value=el('dd');
   group.title=hint;term.setAttribute('aria-label',hint);
   group.append(term,value);counts.append(group);
   return {key,value};
  });
  box.append(heading,metrics,counts);

  let node,interfaces,previous,online;
  select.addEventListener('change',()=>{
   choices.choose(node.id,interfaces,select.value);
   update(node);
   onSelect?.(node);
  });
  function update(next){
   if(!node||node.name!==next.name)select.setAttribute('aria-label',next.name+' 网卡');
   if(!node&&!detail)select.dataset.node=next.id;
   node=next;
   if(detail)put(status,node.online?'实时采样':'最后一次上报');
   // Node-wide gauges are independent of the presence or choice of a NIC.
   for(const {key,value} of countFields)put(value,counterText(node,key));

   const list=node.networkAvailable&&Array.isArray(node.network)?node.network:[];
   if(!interfaces||list.length!==interfaces.length||list.some((nic,i)=>nic.name!==interfaces[i].name||!!nic.default!==!!interfaces[i].default)){
    select.replaceChildren(...list.map(n=>new Option(n.name+(n.default?' · 默认':''),n.name)));
    select.hidden=metrics.hidden=!list.length;empty.hidden=!!list.length;
    if(detail)tags.hidden=!list.length;
   }
   interfaces=list;
   const nic=choices.current(node.id,list);
   if(!nic){previous=null;return;}
   if(select.value!==nic.name)select.value=nic.name;
   if(detail){
    if(virtual.hidden===!!nic.virtual)virtual.hidden=!nic.virtual;
    put(state,node.online?(stateName[nic.state]||nic.state||'可用'):'离线');
   }
   for(const {key,rate,value} of fields){
    if(previous&&previous[key]===nic[key]&&(!rate||online===node.online))continue;
    const text=rate?(node.online&&Number.isFinite(nic[key])?formatBytes(nic[key])+'/s':'—'):formatBytes(nic[key]);
    put(value,text);
   }
   previous=nic;online=node.online;
  }
  return {section,update};
 }
 return {card:()=>view(false),detail:onSelect=>view(true,onSelect)};
}
