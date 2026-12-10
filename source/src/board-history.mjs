// Agents retain 40 CPU samples. A fixed horizontal scale keeps the graph steady
// while a newly connected node is still filling its two-minute window.
const capacity=40, width=112, height=42, step=108/(capacity-1);

export function historyTransition(previous, samples, continuous, remaining=0){
 const history=samples.slice(-capacity);
 let overlap=Math.min(previous.length,history.length);
 while(overlap&&!previous.slice(-overlap).every((value,i)=>value===history[i]))overlap--;
 const added=history.length-overlap;
 const scroll=continuous&&overlap>0&&added>0&&added<=2;
 return {history,points:scroll?[...previous,...history.slice(overlap)]:history,
  offset:scroll?remaining+added*step/width*100:0};
}

export function historyPath(points){
 const coordinates=points.map((value,index)=>{
  const x=110-(points.length-1-index)*step;
  const y=height-3-Math.min(100,Math.max(0,value))*(height-6)/100;
  return x.toFixed(2)+' '+y.toFixed(2);
 });
 if(!coordinates.length)return {line:'',fill:''};
 const line='M'+coordinates.join(' L');
 const left=110-(points.length-1)*step;
 return {line,fill:line+' L110 42 L'+left.toFixed(2)+' 42 Z'};
}

// The visible width represents two minutes, regardless of report arrival jitter.
export const chartWindowMs=120000;
// One 3-second reporting interval plus a short allowance for delivery jitter.
export const chartPlaybackDelayMs=3300;
// Keep points already painted fixed when a faster packet improves the clock offset.
export function alignChartTimeline(timeline, previous, offset){
 const known=new Map(previous.map(point=>[point.at,point.displayAt]));
 let last=-Infinity;
 return timeline.map(stamp=>{
  last=Math.max(last,known.get(stamp.at)??(stamp.at-offset));
  return {...stamp,displayAt:last};
 });
}
export function timedHistoryPath(samples,timeline,anchor){
 const count=Math.min(samples.length,timeline.length);
 const lines=[],fills=[];
 let segment=[],firstX,lastX;
 function finish(){
  if(!segment.length)return;
  const line=segment.join(' ');
  lines.push(segment.length===1?line+' l0 0':line);
  fills.push(line+' L'+lastX+' 42 L'+firstX+' 42 Z');
  segment=[];
 }
 for(let i=0;i<count;i++){
  const atIndex=timeline.length-count+i,stamp=timeline[atIndex];
  const previous=timeline[atIndex-1];
  if(stamp.gap||(previous&&stamp.at-previous.at>6000))finish();
  const x=(width+((stamp.displayAt??stamp.at)-anchor)*width/chartWindowMs).toFixed(2);
  const value=samples[samples.length-count+i];
  const y=(height-3-Math.min(100,Math.max(0,value))*(height-6)/100).toFixed(2);
  if(!segment.length)firstX=x;
  segment.push((segment.length?'L':'M')+x+' '+y);
  lastX=x;
 }
 finish();
 return {line:lines.join(' '),fill:fills.join(' ')};
}
