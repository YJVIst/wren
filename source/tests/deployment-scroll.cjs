// Run from repo root with playwright-core on NODE_PATH and CHROME_BIN set.
// Browser-only fixture: all HTTP and WebSocket requests terminate inside Playwright.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const site='https://wren.invalid';
const messages=['正在连接服务器','正在检查系统与架构','正在拉取并校验 Agent','正在安装独立探针服务','安装完成，等待 WSS 首次上报','Agent 已连接，监控数据已就绪'];
async function check(browser,width,height,tab,fail){
 const mobile=width<900;
 const page=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,colorScheme:mobile?'dark':'light'});
 page.setDefaultTimeout(8000);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const row=i=>({ip:'192.0.2.'+i,username:'root',port:22,visible:true,public:{
  id:'fixture'+i,order:i,name:'测试服务器 '+i,group:'测试',country:'中国',code:'CN',city:'上海',
  online:false,pending:true,history:[],network:[],disks:[],memory:{total:0,used:0}
 }});
 const board={nodes:Array.from({length:17},(_,i)=>row(i+1)),site:{name:'Wren',public:true},preview:false};
 const node=row(18);
 let step=0,sockets=0;
 function progress(){
  node.deployState=step===5?(fail?'failed':'done'):'running';
  node.deployMessage=step===5&&fail?'连接超时':messages[step];
  if(node.deployState==='done')Object.assign(node.public,{online:true,pending:false});
  return {job:{id:'test-job',state:node.deployState,message:node.deployMessage}};
 }
 await page.routeWebSocket(/.*/,ws=>{
  if(ws.url()!=='wss://wren.invalid/api/admin/board-ws'){errors.push('unexpected socket');return ws.close();}
  sockets++;
  ws.send(JSON.stringify(['snapshot',board]));
 });
 await page.route('**/*',route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname;
  if(url.origin!==site)return route.abort();
  const reply=json=>route.fulfill({json});
  if(path==='/')return route.fulfill({contentType:'text/html;charset=utf-8',body:fs.readFileSync('app/view.html','utf8')
   .replaceAll('__SITE_NAME__','Wren').replace('__BOARD_BOOTSTRAP__','<span hidden id="initial-board-session"></span>')});
  if(/^\/assets\/[\w.-]+$/.test(path)||path==='/favicon.svg')return route.fulfill({path:'public'+path});
  if(path==='/api/session')return reply({authenticated:true,csrf:'fixture'});
  if(path==='/api/public/theme')return reply({theme:{preset:'default',revision:'1'}});
  if(path==='/api/admin/ops/status')return reply({});
  if(path==='/api/admin/nodes'){
   if(request.method()==='POST'){board.nodes.push(node);return reply({node});}
   return reply(board);
  }
  if(path==='/api/admin/deploy')return reply(progress());
  if(path==='/api/admin/deploy/test-job'){step++;return reply(progress());}
  errors.push(path);return route.abort();
 });
 try{
  await page.goto(site);
  await page.locator('#admin-badge').click();
  if(tab==='servers')await page.locator('[data-tab="servers"]').click();
  await page.locator('tr[data-id="fixture17"]').waitFor();
  await page.getByRole('button',{name:'添加服务器'}).click();
  for(const [key,value] of Object.entries({name:node.public.name,ip:node.ip,password:'fixture'}))
   await page.locator('#node-form [name="'+key+'"]').fill(value);
  await page.locator('#node-save').click();
  const status=page.locator('tr[data-id="fixture18"] .deploy-status');
  await status.waitFor();
  const positions=[];
  const toolbar=await page.locator('.list-toolbar').elementHandle();
  const filter=page.locator(tab==='servers'?'input[name="server-query"]':'button[data-scope="pending"]');
  if(tab==='servers')await filter.fill('测试服务器');
  else if(fail)await filter.click();
  await filter.focus();
  for(let i=1;i<=5;i++){
   const before=await page.evaluate(index=>{
    window.scrollTo({top:document.documentElement.scrollHeight-innerHeight-100-index*15,behavior:'instant'});
    return scrollY;
   },i);
   assert.ok(before>150);
   const target=i===5?page.locator('#toast'):status;
   await target.filter({hasText:i===5&&fail?'连接超时':messages[i]}).waitFor();
   await page.waitForTimeout(100);
   const after=await page.evaluate(()=>scrollY);
   positions.push([before,after]);
   console.log(width,tab,i,before,after);
  }
  assert.equal(step,5);
  assert.equal(await status.count(),fail?1:0);
  assert.deepEqual(errors,[]);
  assert.ok(positions.every(([a,b])=>Math.abs(a-b)<=1),'deployment changed scroll position');
  assert.equal(sockets,1);
  assert.ok(await toolbar.evaluate(el=>el.isConnected));
  assert.ok(await filter.evaluate(el=>document.activeElement===el));
  if(tab==='overview'&&fail)assert.equal(await filter.getAttribute('aria-pressed'),'true');
 }finally{await page.close();}
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
 try{
  const results=await Promise.allSettled([
   check(browser,1440,900,'servers',false),check(browser,390,844,'overview',true),
   check(browser,1168,911,'overview',false),check(browser,320,700,'servers',true),
   check(browser,844,390,'servers',false)
  ]);
  for(const r of results)if(r.status==='rejected'){console.error(r.reason);process.exitCode=1;}
 }finally{await browser.close();}
})();
