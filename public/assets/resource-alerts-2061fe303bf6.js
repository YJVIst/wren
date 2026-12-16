const metrics=[
 ['cpu','CPU',100],['memory','内存',100],['disk','磁盘',100],['swap','Swap',100],
 ['processCpu','进程 CPU',10000],['processMemory','进程内存',100],
];
const names=new Map(metrics.map(([key,name])=>[key,name]));
const path='/api/admin/resource-alerts';

export async function alertSettings(panel,{el,api,field,heading,records,toast}){
 const box=el('section','glass admin-box settings-box alert-settings');
 box.append(heading('资源告警','持续达到阈值时在服务器卡片上提醒'));
 panel.append(box);
 const error=el('p','form-error');
 error.setAttribute('role','alert');
 box.append(error);
 let config;
 try{config=await api(path);}catch(e){error.textContent=e.message;return;}
 if(!box.isConnected)return;
 const form=el('form','settings-form'),scope=el('select'),scopeLabel=el('label','form-field','应用范围');
 scope.name='alertScope';
 const choices=records.filter(n=>!n.removing&&!n.demo);
 function options(id){
  scope.replaceChildren(new Option('全部服务器 · 默认规则',''));
  for(const {public:n} of choices)scope.add(new Option(n.name+(config.overrides[n.id]?' · 独立规则':''),n.id));
  scope.value=id;
 }
 options('');scopeLabel.append(scope);
 const toggle=(name,title)=>{
  const row=el('label','check-field'),input=el('input');
  input.type='checkbox';input.name=name;row.append(input,document.createTextNode(title));
  return [row,input];
 };
 const [followRow,follow]=toggle('inheritAlerts','跟随默认规则');
 const [enabledRow,enabled]=toggle('alertsEnabled','启用资源告警');
 const [durationLabel,duration]=field('持续时间（秒）','number','alertDuration','');
 duration.min='15';duration.max='3600';duration.required=true;
 const grid=el('div','alert-thresholds'),inputs=new Map();
 for(const [key,label,max] of metrics){
  const [row,input]=field(label+'（%）','number','alert-'+key,'');
  input.required=true;input.min='0';input.max=String(max);input.step='1';
  inputs.set(key,input);grid.append(row);
 }
 const explanation=el('p','form-footnote','阈值填 0 可关闭单项。进程 CPU 按单核 100% 计算，多核可超过 100%。进程内存按驻留内存占整机总内存计算。');
 const note=el('p','form-footnote','持续时间可设 15 至 3600 秒，回落 '+config.recovery+' 秒后解除。已启用的 Telegram 通知可在通知事件中开关资源告警。');
 const save=el('button','primary-button','保存告警规则'),reset=el('button','secondary-button','填入推荐值');
 save.type='submit';reset.type='button';
 const buttons=el('div','alert-actions');
 buttons.append(save,reset);form.append(scopeLabel,followRow,enabledRow,durationLabel,grid,explanation,note,error,buttons);box.append(form);
 function lock(){
  const inherit=!!scope.value&&follow.checked;
  enabled.disabled=reset.disabled=inherit;
  duration.disabled=inherit||!enabled.checked;
  for(const input of inputs.values())input.disabled=duration.disabled;
 }
 function fill(r){
  enabled.checked=r.enabled;duration.value=String(r.duration);
  for(const [key,input] of inputs)input.value=String(r[key]);
  lock();error.textContent='';
 }
 function select(){
  followRow.hidden=!scope.value;follow.checked=!!scope.value&&!config.overrides[scope.value];
  fill(config.overrides[scope.value]??config.defaults);
 }
 scope.onchange=select;enabled.onchange=lock;
 follow.onchange=()=>fill(follow.checked?config.defaults:config.overrides[scope.value]??config.defaults);
 reset.onclick=()=>fill(config.recommended);
 select();
 form.onsubmit=async e=>{
  e.preventDefault();
  if(save.disabled)return;
  const nodeId=scope.value;
  const rules=nodeId&&follow.checked?null:{
   enabled:enabled.checked,duration:duration.valueAsNumber,
   ...Object.fromEntries([...inputs].map(([key,input])=>[key,input.valueAsNumber])),
  };
  scope.disabled=save.disabled=follow.disabled=reset.disabled=enabled.disabled=duration.disabled=true;
  for(const input of inputs.values())input.disabled=true;
  try{
   config=await api(path,'PUT',{nodeId,rules});
   options(nodeId);select();toast('资源告警规则已保存');
  }catch(e){error.textContent=e.message;}
  finally{scope.disabled=save.disabled=follow.disabled=false;lock();}
 };
}

const percent=v=>Number.isFinite(v)?v.toFixed(1)+'%':'—';
export function processPanel(root,el){
 const section=el('section','process-monitor'),alerts=el('div','incident-list');
 const header=el('div','section-heading'),list=el('div','process-list'),note=el('p','form-footnote');
 header.append(el('h3','','进程监控'),el('span','','仅管理员可见'));
 section.append(header,list,note);root.querySelector('.resource-warning').after(alerts);root.append(section);
 let last;
 return r=>{
  const active=r?.resourceDetails,processes=r?.processMonitor;
  const visible=!!r?.public.online&&!r.demo;
  const signature=JSON.stringify([visible,active,processes]);
  if(signature===last)return;
  last=signature;
  alerts.hidden=!visible||!active?.length;section.hidden=!visible||!processes;
  alerts.replaceChildren();list.replaceChildren();
  if(!alerts.hidden){
   for(const item of active){
    const row=el('div','incident-item');
    const title=[names.get(item.kind),item.name,item.pid?'PID '+item.pid:''].filter(Boolean).join(' · ');
    const when=new Date(item.since*1000).toLocaleTimeString('zh-CN',{hour12:false});
    row.append(el('strong','',title),el('span','',(item.recovering?'回落观察中':'当前 '+percent(item.value))+' · 阈值 '+item.limit+'% · '+when+' 起'));
    alerts.append(row);
   }
  }
  if(section.hidden)return;
  const line=(name,cpu,mem)=>{
   const row=el('div','process-line');row.append(el('span','',name),el('span','',cpu),el('span','',mem));list.append(row);
  };
  line('进程 / PID','CPU','内存');
  for(const item of processes.items)line(item.name+' / '+item.pid,percent(item.cpu),percent(item.memory));
  note.textContent=processes.limited?'本次采样达到上限，仅显示部分进程。':'按启用的进程阈值占比显示前三项。CPU 以单核为 100%。';
 };
}
