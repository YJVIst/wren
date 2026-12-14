import {createPager} from "/assets/pagination-70b506a3304a.js";
export const currencies='CNY USD EUR GBP HKD TWD SGD JPY KRW AUD CAD NZD CHF SEK NOK DKK PLN CZK HUF RON RUB UAH TRY INR IDR MYR THB PHP VND BRL MXN ZAR AED SAR ILS PKR BDT ARS CLP ISK BHD KWD OMR JOD TND'.split(' ');
export function precision(code){return ['JPY','KRW','VND','CLP','ISK'].includes(code)?0:['BHD','KWD','OMR','JOD','TND'].includes(code)?3:2;}
export function money(amount,code){if(amount===''||amount==null||!currencies.includes(code))return '金额未设置';return code+' '+Number(amount).toLocaleString('zh-CN',{minimumFractionDigits:precision(code),maximumFractionDigits:precision(code)});}
export function totals(nodes){const sums=new Map();let unknown=0;for(const n of nodes){if(!n.renewalAmount||!currencies.includes(n.renewalCurrency)){unknown++;continue;}const p=precision(n.renewalCurrency),[w,f='']=n.renewalAmount.split('.');const minor=Number(w)*10**p+Number(f.padEnd(p,'0'));sums.set(n.renewalCurrency,(sums.get(n.renewalCurrency)||0)+minor);}return [...sums].sort(([a],[b])=>a.localeCompare(b)).map(([c,n])=>money((n/10**precision(c)).toFixed(precision(c)),c)).concat(unknown?[unknown+' 台金额未设置']:[]).join(' · ');}
export function cycleLabel(n){return n.renewalCycleLabel||'每 30 天';}
export function setupLeaseFields(form){
 const preset=form.elements.renewalPreset,days=form.elements.renewalDays,currency=form.elements.renewalCurrency,amount=form.elements.renewalAmount;
 currency.replaceChildren(...currencies.map(c=>new Option(c,c)));
 const update=()=>{days.closest('label').hidden=preset.value!=='days';days.required=preset.value==='days';const p=precision(currency.value);amount.pattern=p?'[0-9]{1,9}(\\.[0-9]{1,'+p+'})?':'[0-9]{1,9}';amount.placeholder=p?'例如 29.90':'例如 1000';};
 preset.addEventListener('change',update);currency.addEventListener('change',update);
 return record=>{
  const c=record?.renewalCycle||{unit:'months',count:1};
  for(const option of [...preset.options])if(option.dataset.extra)option.remove();
  const value=c.unit==='days'?'days':'months:'+c.count;
  if(![...preset.options].some(o=>o.value===value)){const option=new Option('每 '+c.count+' 个月',value);option.dataset.extra='1';preset.append(option);}
  preset.value=value;days.value=c.unit==='days'?c.count:30;
  amount.value=record?.renewalAmount||'';currency.value=record?.renewalCurrency||'CNY';update();
 };
}
export function leaseInput(form){const p=form.elements.renewalPreset.value;return {renewalCycle:p==='days'?{unit:'days',count:Number(form.elements.renewalDays.value)}:{unit:'months',count:Number(p.split(':')[1])},renewalAmount:form.elements.renewalAmount.value.trim(),renewalCurrency:form.elements.renewalCurrency.value};}
export async function showBilling({panel,el,api,records,edit,heading}){
 const layout=el('div','billing-layout'),box=el('section','glass admin-box billing-box'),body=el('div','billing-content');
 box.append(heading('费用概览'),body);
 body.textContent='正在读取…';layout.append(box);panel.append(layout);
 try{
  const data=await api('/api/admin/billing');if(!box.isConnected)return;
  const metrics=[['折合月支出','monthly'],['折合年支出','yearly'],['30 天内到期','next30Days'],['已到期未确认','overdue']];
  const budget=el('table','node-table budget-table'),columns=el('thead'),titles=el('tr'),totals=el('tbody');
  for(const name of ['币种',...metrics.map(([label])=>label)])titles.append(el('th','',name));
  columns.append(titles);budget.append(columns,totals);
  for(const row of data.currencies){
   const line=el('tr','billing-card'),currency=el('td','currency-heading');
   currency.append(el('strong','',row.currency),el('small','',row.nodes+' 台'));line.append(currency);
   for(const [label,key] of metrics){
    const value=el('td',key==='overdue'&&Number(row[key])>0?'billing-overdue':'');
    value.dataset.label=label;
    value.textContent=money(row[key],row.currency);
    line.append(value);
   }
   totals.append(line);
  }
  body.replaceChildren();
  if(data.currencies.length)body.append(budget);
  if(!data.currencies.length)body.append(el('p','admin-empty','填写续费金额和到期时间并开启续费提醒后，即可查看汇总。'));
  if(data.unpriced)body.append(el('p','form-footnote billing-unpriced',data.unpriced+' 台尚未填写金额，未计入合计。'));
  const guide=el('details','billing-guide');
  guide.append(el('summary','','统计口径'),el('p','form-footnote','仅统计已开启续费提醒且有到期时间的服务器。月、年支出按周期折算，按天计费按一年 365 天估算。未来 30 天仅统计每台服务器下一次到期的金额，不含已到期项。'));
  box.querySelector('.admin-section-heading').append(guide);
  const entries=records.filter(n=>!n.demo&&!n.removing);
  const details=el('section','glass admin-box billing-detail'),title=heading('续费明细');
  title.append(el('span','table-count',entries.length+' 台服务器'));details.append(title);layout.append(details);
  const scroll=el('div','table-scroll'),table=el('table','node-table renewal-table'),head=el('tr');
  for(const h of ['服务器','每期金额','到期时间','提醒','操作'])head.append(el('th','',h));
  const thead=el('thead');thead.append(head);table.append(thead);
  const tbody=el('tbody');
  const pager=createPager(el,()=>{drawPage();details.scrollIntoView({block:'start'});},50,'续费明细');
  function drawPage(){
   const {start,end}=pager.range(entries.length);
   tbody.replaceChildren();
   for(const r of entries.slice(start,end)){
    const tr=el('tr'),name=el('td'),price=el('td'),expiry=el('td'),reminder=el('td'),actions=el('td');
    name.append(el('strong','',r.public.name));
    if(r.providerName)name.append(el('small','',r.providerName));
    price.append(el('strong','',money(r.renewalAmount,r.renewalCurrency)),el('small','',cycleLabel(r)));
    if(r.expiresAt){
     const at=new Date(r.expiresAt);
     expiry.append(el('span',r.renewalDue?'expiry-due':'',at.toLocaleDateString('zh-CN')),el('small','',at.toLocaleTimeString('zh-CN',{hour12:false})));
    }else expiry.textContent='未设置';
    reminder.append(el('span','reminder-state'+(r.notifyRenewal?' enabled':''),r.notifyRenewal?'已开启':'已关闭'));
    const b=el('button','table-button','编辑');b.type='button';b.onclick=()=>edit(r.public.id);
    actions.append(b);tr.append(name,price,expiry,reminder,actions);tbody.append(tr);
   }
  }
  drawPage();
  table.append(tbody);scroll.append(table);details.append(scroll,pager.root);
  if(!entries.length)details.append(el('p','admin-empty','暂无服务器'));
 }catch(e){if(box.isConnected)body.textContent=e.message;}
}
