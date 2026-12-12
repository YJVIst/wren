// Each connection begins with a snapshot. Copy only the changed branch so an
// earlier render can still compare its references and the wire snapshot stays intact.
const nodeId=row=>row.public?.id??row.id;
const historyLimit=48;
function appendSamples(row,operation){
 const [,end,base,points]=operation;
 if(!Number.isSafeInteger(base)||!Number.isSafeInteger(end)||!Array.isArray(points)||
    !points.length||points.length>historyLimit||end-base!==points.length)
  throw Error('采样批次无效');
 if(row.sampleSequence===end)return row;
 if(row.sampleSequence!==base||!row.sampleTimeline?.length||!Array.isArray(row.history))
  throw Error('采样序号需要同步');
 const timeline=[...row.sampleTimeline],history=[...row.history];
 let disk=[...(row.diskRateHistory??[])];
 for(const [at,cpu,,gap,rates] of points){
  if(!Number.isSafeInteger(at)||at<=timeline.at(-1).at||!Number.isFinite(cpu)||
     (rates!=null&&(!Array.isArray(rates)||rates.length!==2||!rates.every(n=>Number.isSafeInteger(n)&&n>=0))))throw Error('采样点无效');
  timeline.push(gap?{at,gap:true}:{at});history.push(cpu);
  if(rates==null)disk=[];else disk.push(rates);
 }
 const next={...row,sampleSequence:end,sampleTimeline:timeline.slice(-historyLimit),history:history.slice(-historyLimit)};
 if(disk.length)next.diskRateHistory=disk.slice(-historyLimit);else delete next.diskRateHistory;
 return next;
}
function edit(value,path,index,operation){
 const key=path[index];
 if(index+1===path.length&&key==='sampleSequence'&&operation.length===4)return appendSamples(value,operation);
 const copy={...value};
 if(index+1<path.length)copy[key]=edit(value[key],path,index+1,operation);
 else if(operation.length===1)delete copy[key];
 else Object.defineProperty(copy,key,{value:operation[1],enumerable:true,writable:true,configurable:true});
 return copy;
}
export function mergeBoard(board,change){
 if(!board)throw Error('实时数据需要重新同步');
 const rows=new Map(board.nodes.map(row=>[nodeId(row),row]));
 for(const row of change.put??[])rows.set(nodeId(row),row);
 for(const [id,operations] of change.patch??[]){
  let row=rows.get(id);
  if(!row)throw Error('缺少节点快照');
  for(const operation of operations)row=edit(row,operation[0],0,operation);
  rows.set(id,row);
 }
 const nodes=change.order?change.order.map(id=>{
  if(!rows.has(id))throw Error('节点顺序需要重新同步');
  return rows.get(id);
 }):[...rows.values()];
 return {nodes,site:change.site??board.site,preview:change.preview??board.preview,
  themeRevision:change.themeRevision??board.themeRevision,checkedAt:change.checkedAt??board.checkedAt};
}

export function subscribeBoard(isAdmin,{onData,onFailure,onDenied}){
 const path=isAdmin?'/api/admin/board-ws':'/api/public/board-ws';
 const url='wss://'+location.host+path;
 let socket,board,timer,demoTimer,lastRender=0,lastRetry=-Infinity,closed=false;
 function disconnect(){
  clearTimeout(timer);clearTimeout(demoTimer);
  if(socket){
   const previous=socket;socket=null;
   previous.onclose=previous.onerror=previous.onmessage=null;previous.close();
  }
 }
 function close(){closed=true;disconnect();}
 function failed(){if(!closed){close();onFailure();}}
 function watchdog(delay){clearTimeout(timer);timer=setTimeout(lost,delay);}
 function render(){
  onData(board);lastRender=Date.now();
  clearTimeout(demoTimer);
  if(board.preview&&board.nodes.some(n=>n.demo))demoTimer=setTimeout(()=>{if(!closed&&Date.now()-lastRender>=950)render();},1000);
 }
 function lost(){
  if(closed)return;
  const now=performance.now();
  if(board&&now-lastRetry>=25000){
   lastRetry=now;disconnect();board=null;timer=setTimeout(start,350);
  }else failed();
 }
 function start(){
  if(closed)return;
  try{
   if(location.protocol!=='https:'){failed();return;}
   const current=socket=new WebSocket(url);
   current.onmessage=event=>{
    if(closed||socket!==current)return;
    try{
     const [kind,data]=JSON.parse(event.data);
     if(kind==='denied'){close();onDenied(data);return;}
     if(kind==='ping'){if(board)watchdog(25000);return;}
     if(kind==='snapshot'&&Array.isArray(data?.nodes))board=data;
     else if(kind==='delta')board=mergeBoard(board,data);
     else throw Error('看板消息无效');
     watchdog(25000);render();
    }catch{lost();}
   };
   current.onclose=current.onerror=()=>{if(socket===current)lost();};
   watchdog(8000);
  }catch{failed();}
 }
 start();
 return close;
}
