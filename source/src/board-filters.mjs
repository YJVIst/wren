// Keep the native select in charge of focus, keyboard interaction and form values.
// The leading icon also works in browsers whose system picker only accepts text.
export function boardFilter(select,makeIcon,onChange){
 const slot=select.parentElement.querySelector('.filter-icon');
 const rich=CSS.supports('appearance:base-select')&&CSS.supports('selector(::picker(select))');
 // Give the selected label a real box so a long name can ellipsize before the chevron.
 if(rich){
  const trigger=document.createElement('button');
  trigger.type='button';
  trigger.append(document.createElement('selectedcontent'));
  select.prepend(trigger);
 }
 const initial=Array.from(select.children);
 function decorate(option){
  if(!rich)return;
  const graphic=document.createElement('span');
  graphic.className='filter-icon';graphic.setAttribute('aria-hidden','true');
  graphic.append(makeIcon(option.value));
  const label=document.createElement('span');
  label.className='filter-option-label';label.textContent=option.textContent;
  option.replaceChildren(graphic,label);
 }
 function sync(value){
  if(value!==select.value)select.value=value;
  if(slot.dataset.value===select.value)return;
  slot.dataset.value=select.value;
  slot.replaceChildren(makeIcon(select.value));
  select.title=select.selectedOptions[0]?.textContent||'';
 }
 function update(values,prefix,selected){
  const options=select.options;
  if(options.length!==values.length+1||values.some((v,i)=>options[i+1].value!==prefix+v)){
   const choices=values.map(value=>{
    const option=new Option(value||'未分组',prefix+value);
    decorate(option);
    return option;
   });
   select.replaceChildren(...initial,...choices);
  }
  sync(selected);
 }
 for(const option of select.options)decorate(option);
 sync(select.value);
 select.addEventListener('change',()=>{
  sync(select.value);
  onChange(select.value);
 });
 return {update,sync};
}
