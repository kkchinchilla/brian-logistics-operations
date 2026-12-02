/* Brian-only table configuration. Drafts stay local until the reviewed save. */
const AttendanceBoardSettings1469=(()=>{
 let state=null,dialog=null,returnFocus=null,previousOverflow='',background=[];
 const copy=x=>JSON.parse(JSON.stringify(x));
 const counts=groups=>Object.fromEntries(groups.map(g=>[g.key,g.count]));
 const clean=groups=>groups.map(({key,label,prefix,default_slots,active})=>({key,label:label.trim(),prefix:prefix.trim(),default_slots:Number(default_slots),active}));
 const active=()=>state.draft.filter(g=>g.active);
 const driverIds=list=>(list||[]).map(d=>d.id);
 const driverOrderAvailable=()=>Array.isArray(state.initial.driver_order_settings?.drivers);
 const driverDirty=()=>JSON.stringify(driverIds(state.driverDraft))!==JSON.stringify(driverIds(state.initial.driver_order_settings?.drivers));
 const dirty=()=>state&&(driverDirty()||JSON.stringify(clean(state.draft))!==JSON.stringify(clean(state.initial.catalog))||JSON.stringify(state.columns)!==JSON.stringify(counts(state.initial.groups)));
 const error=message=>{const el=document.getElementById('board-settings-error');if(el){el.textContent=message;el.hidden=!message;if(message)el.scrollIntoView?.({block:'nearest'});}};
 const button=(action,label,extra='')=>`<button type="button" class="btn" data-board-action="${action}" ${extra}>${label}</button>`;
 function preview(groups){
  return `<div class="board-settings-preview" tabindex="0" aria-label="表頭預覽，可左右捲動"><table><thead><tr><th rowspan="2">司機</th><th rowspan="2">休假</th>${groups.map(g=>`<th colspan="${g.count*2}">${esc(g.label||'未命名群組')}</th>`).join('')}</tr><tr>${groups.map(g=>Array.from({length:g.count},(_,i)=>`<th>${esc((g.prefix||'')+(i+1))}</th><th>車號</th>`).join('')).join('')}</tr></thead></table></div>`;
 }
 function previewGroups(){return state.tab==='shared'?active().map(g=>({...g,count:Number.isInteger(g.default_slots)&&g.default_slots>0&&g.default_slots<=30?g.default_slots:1})):state.initial.groups.map(g=>({...g,count:state.columns[g.key]}));}
 function validate(){
  if(state.tab!=='shared')return;
  const groups=active(),names=new Set();if(!groups.length||groups.length>30)throw Error('請保留 1 至 30 個啟用中的群組。');
  for(const g of groups){
   const label=g.label.trim();if(!label||label.length>30)throw Error('請填寫群組名稱，最多 30 字。');
   if(names.has(label.toLocaleLowerCase()))throw Error('群組名稱重複，請使用不同名稱。');names.add(label.toLocaleLowerCase());
   if(g.prefix.length>12||!Number.isInteger(g.default_slots)||g.default_slots<1||g.default_slots>30)throw Error('欄位簡稱最多 12 字，預設欄數須為 1–30。');
  }
 }
 function row(g,index){
  const refs=state.initial.catalog.find(x=>x.key===g.key),blocked=refs&&(refs.open_dates||refs.templates);
  return `<li class="board-group-row" data-group="${esc(g.key)}"><div class="board-group-order"><span class="board-drag" draggable="true" tabindex="0" aria-label="拖曳${esc(g.label)}排序；也可使用旁邊的上下按鈕">⠿</span><span>${index+1}</span><div>${button('up','↑',`aria-label="上移${esc(g.label)}" ${index===0?'disabled':''}`)}${button('down','↓',`aria-label="下移${esc(g.label)}" ${index===active().length-1?'disabled':''}`)}</div></div><label>群組名稱<input class="field" data-group-field="label" value="${esc(g.label)}" maxlength="30" autocomplete="off"></label><label>欄位簡稱<span class="board-optional">選填</span><input class="field" data-group-field="prefix" value="${esc(g.prefix)}" maxlength="12" autocomplete="off"></label><label>預設欄數<input class="field" data-group-field="default_slots" type="number" min="1" max="30" step="1" value="${g.default_slots}"></label><div class="board-group-retire">${button('retire','停用',`aria-label="停用${esc(g.label)}" ${blocked?'aria-describedby="board-reference-note"':''}`)}${blocked?`<small>${Number(refs.open_dates)} 個未結案日期<br>${Number(refs.templates)} 份範本使用中</small>`:'<small>可停用</small>'}</div></li>`;
 }
 function driverRows(preview=false){
  return `<ol class="board-driver-list1476 ${preview?'is-preview':''}">${state.driverDraft.map((d,i)=>`<li class="board-driver-row1476" data-driver="${esc(d.id)}">${preview?'':`<span class="board-drag" draggable="true" tabindex="0" aria-label="拖曳${esc(d.label)}排序；也可按方向鍵上下移動">⠿</span>`}<span class="board-driver-number1476">${i+1}</span><div class="board-driver-name1476"><strong>${esc(d.label)}</strong>${d.active?'':'<small>已停用 · 有出勤紀錄時顯示</small>'}</div>${preview?'':`<div class="board-driver-move1476">${button('driver-up','↑',`aria-label="上移${esc(d.label)}" ${i===0?'disabled':''}`)}${button('driver-down','↓',`aria-label="下移${esc(d.label)}" ${i===state.driverDraft.length-1?'disabled':''}`)}</div>`}</li>`).join('')}</ol>${state.driverDraft.length?'':'<p>尚無司機帳號。</p>'}`;
 }
 function focusDriver(id,action){
  const row=dialog.querySelector(`[data-driver="${CSS.escape(id)}"]`),button=row?.querySelector(`[data-board-action="${action}"]:not(:disabled)`);
  (button||row?.querySelector('.board-drag'))?.focus();row?.scrollIntoView?.({block:'nearest'});
 }
 function moveDriver(id,delta){
  const from=state.driverDraft.findIndex(d=>d.id===id),to=from+delta;
  if(from<0||to<0||to>=state.driverDraft.length)return;
  [state.driverDraft[from],state.driverDraft[to]]=[state.driverDraft[to],state.driverDraft[from]];
  render();focusDriver(id,delta<0?'driver-up':'driver-down');
 }
 function changes(){
  if(state.tab==='drivers')return driverDirty()?[`司機顯示順序已調整（共 ${state.driverDraft.length} 位）；請確認下方排列。`]:[];
  if(state.tab==='daily')return state.initial.groups.filter(g=>g.count!==state.columns[g.key]).map(g=>`${g.label}：${g.count} → ${state.columns[g.key]} 欄`);
  const before=state.initial.catalog,out=[];
  for(const g of state.draft){
   const old=before.find(x=>x.key===g.key);
   if(!old){if(g.active)out.push(`新增「${g.label}」 · 預設 ${g.default_slots} 欄`);continue;}
   if(old.active!==g.active)out.push(`${g.active?'重新啟用':'停用'}「${g.label}」`);
   if(old.label!==g.label.trim())out.push(`群組名稱：${old.label} → ${g.label.trim()}`);
   if(old.prefix!==g.prefix.trim())out.push(`${g.label}欄位簡稱：${old.prefix||'無'} → ${g.prefix.trim()||'無'}`);
   if(old.default_slots!==g.default_slots)out.push(`${g.label}預設欄數：${old.default_slots} → ${g.default_slots}`);
  }
  if(before.filter(x=>x.active).map(x=>x.key).join('|')!==active().map(x=>x.key).join('|'))out.push('群組順序：'+active().map(x=>x.label).join(' → '));
  return out;
 }
 function scope(){if(state.tab==='drivers')return '<p>司機順序套用至所有未結案及未來日期，並由全公司共用。已結案日期保留原順序。</p><p>新增司機會排在最後；停用司機僅在有紀錄的日期顯示。調整順序不會改變排班或司機資料。</p>';return state.tab==='shared'?'<p>群組名稱與順序套用至所有未結案及未來日期。已結案日期保留結案時的版型。</p><p>預設欄數適用於尚未設定欄數的日期；已有設定的日期保留原欄數。有資料的欄位會保留。</p>':`<p>只調整 <strong>${esc(state.date)}</strong> 的欄數。共用版型與其他日期不受影響。</p>`;}
 function render(){
  const shared=state.tab==='shared',driverTab=state.tab==='drivers',review=state.review;
  dialog.innerHTML=`<header class="board-settings-header"><div><div class="eyebrow">每日出勤 / TABLE SETTINGS</div><h2 id="board-settings-title">${review?'確認表格變更':'表格設定'}</h2><p>Brian 專用 · 全公司共用的出勤表</p></div>${button('close','×','id="board-settings-close" aria-label="關閉表格設定"')}</header>
  ${review?'':`<div class="board-settings-tabs" role="tablist" aria-label="設定範圍">${[['shared','共用版型'],['daily',`當日欄數<span>${esc(state.date)}</span>`],...(driverOrderAvailable()?[['drivers','司機順序']]:[])].map(([key,label])=>`<button type="button" id="board-tab-${key}" role="tab" aria-controls="board-settings-body" data-board-action="${key}" aria-selected="${state.tab===key}" tabindex="${state.tab===key?0:-1}">${label}</button>`).join('')}</div>`}
  <div class="board-settings-body" id="board-settings-body" ${review?'':`role="tabpanel" aria-labelledby="board-tab-${state.tab}"`}>
  ${review?`<h3>本次變更</h3><ul class="board-change-list">${changes().map(x=>`<li>${esc(x)}</li>`).join('')}</ul><div class="board-settings-scope">${scope()}</div>`:driverTab?`<div class="board-settings-intro"><h3>司機顯示順序</h3><p>拖曳或使用上下按鈕排序。此清單包含啟用與停用的司機；出勤表仍只顯示符合當日條件的司機。</p></div>${driverRows()}`:shared?`<div class="board-settings-intro"><h3>群組與順序</h3><p>拖曳或使用上下按鈕調整順序；群組與路線溫層分開設定。</p></div><ol class="board-group-list">${active().map(row).join('')}</ol><div class="board-settings-add">${button('add','＋ 新增群組',active().length>=30?'disabled':'')}<p id="board-reference-note">使用中的群組須先處理未結案排班與範本，才能停用。</p></div>${state.draft.some(g=>!g.active)?`<details class="board-archived"><summary>已停用群組（${state.draft.filter(g=>!g.active).length}）</summary>${state.draft.filter(g=>!g.active).map(g=>`<div data-group="${esc(g.key)}"><span>${esc(g.label)}</span>${button('restore','重新啟用')}</div>`).join('')}</details>`:''}`:`<div class="board-settings-intro"><h3>${esc(state.date)} · 當日欄數</h3><p>${state.initial.closed?'此日期已結案，保留結案時版型。重新開啟日期後才能調整欄數。':'每一欄包含「路線＋車號」。已有資料的欄位不能移除。'}</p></div><div class="board-daily-list">${state.initial.groups.map(g=>{const min=Math.max(1,state.initial.used[g.key]||0),n=state.columns[g.key];return `<div class="board-daily-row" data-group="${esc(g.key)}"><div><strong>${esc(g.label)}</strong><small>${min>1?`已有資料至第 ${min} 欄`:'至少保留 1 欄'}</small></div><div class="board-stepper">${button('minus','−',`aria-label="減少${esc(g.label)}欄數" ${n<=min||state.initial.closed?'disabled':''}`)}<output>${n}</output>${button('plus','＋',`aria-label="增加${esc(g.label)}欄數" ${n>=30||state.initial.closed?'disabled':''}`)}</div></div>`;}).join('')}</div>`}
  ${driverTab?(review?`<section class="board-preview-section"><h3>司機順序預覽</h3>${driverRows(true)}</section>`:''):`<section class="board-preview-section"><h3>表頭預覽${shared?' · 預設欄數':''}</h3><div id="board-preview-content">${preview(previewGroups())}</div><p>左右捲動查看全部欄位。${shared?'名稱、順序與欄數可在儲存前確認。':''}</p></section>`}
  ${review?'':`<div class="board-settings-scope">${scope()}</div>`}
  <p class="board-settings-error" id="board-settings-error" role="alert" hidden></p></div>
  <footer class="board-settings-footer"><span>${review?'確認後立即套用':'變更尚未儲存'}</span><div>${button(review?'back':'close',review?'返回編輯':'取消')}${button(review?'save':'review',review?'確認儲存':'預覽變更',`id="board-settings-save" ${state.initial.closed&&state.tab==='daily'?'disabled':''}`)}</div></footer>`;
  dialog.querySelector('#board-settings-save')?.classList.add('primary');
 }
 function move(key,delta){
  const ordered=active(),index=ordered.findIndex(g=>g.key===key),target=ordered[index+delta];if(!target)return;
  const from=state.draft.findIndex(g=>g.key===key),to=state.draft.indexOf(target);[state.draft[from],state.draft[to]]=[state.draft[to],state.draft[from]];
  render();dialog.querySelector(`[data-group="${CSS.escape(key)}"] [data-board-action="${delta<0?'up':'down'}"]`)?.focus();
 }
 async function action(action,key){
  if(!state||state.busy)return;
  error('');
  try{
   if(action==='close'){close();return;}
   if(['shared','daily','drivers'].includes(action)){
    if(action==='drivers'&&!driverOrderAvailable())return;
    if(action===state.tab)return;
    if(changes().length){if(!confirm('目前分頁的變更尚未儲存，切換後將放棄這些變更。確定切換？'))return;if(state.tab==='shared')state.draft=copy(state.initial.catalog);else if(state.tab==='drivers')state.driverDraft=copy(state.initial.driver_order_settings.drivers);else state.columns=counts(state.initial.groups);}
    state.tab=action;state.review=false;render();dialog.querySelector(`#board-tab-${action}`)?.focus();return;
   }
   if(action==='driver-up'||action==='driver-down'){moveDriver(key,action==='driver-up'?-1:1);return;}
   if(action==='up'||action==='down'){move(key,action==='up'?-1:1);return;}
   if(action==='add'){
    if(active().length>=30)return;
    const g={key:'group_'+uuid143(),label:'',prefix:'',default_slots:1,active:true};state.draft.push(g);render();dialog.querySelector(`[data-group="${g.key}"] input`)?.focus();return;
   }
   if(action==='retire'||action==='restore'){
    const g=state.draft.find(x=>x.key===key),refs=state.initial.catalog.find(x=>x.key===key);if(!g)return;
    if(action==='retire'&&refs&&(refs.open_dates||refs.templates))throw Error(`「${g.label}」仍用於 ${refs.open_dates} 個未結案日期、${refs.templates} 份範本，請先調整後再停用。`);
    if(action==='retire'&&active().length===1)throw Error('請至少保留一個啟用中的群組。');
    if(action==='restore'&&active().length>=30)throw Error('最多啟用 30 個群組。');
    if(action==='retire'&&!refs)state.draft=state.draft.filter(x=>x.key!==key);else g.active=action==='restore';render();return;
   }
   if(action==='minus'||action==='plus'){
    if(state.initial.closed||state.tab!=='daily')return;
    state.columns[key]=Math.max(Math.max(1,state.initial.used[key]||0),Math.min(30,state.columns[key]+(action==='plus'?1:-1)));render();return;
   }
   if(action==='back'){state.review=false;render();return;}
   if(action==='review'){validate();if(!changes().length)throw Error('目前沒有變更。');state.review=true;render();dialog.querySelector('#board-settings-title').scrollIntoView?.();dialog.querySelector('#board-settings-save').focus();return;}
   if(action==='save'){
    validate();state.busy=true;dialog.setAttribute('aria-busy','true');dialog.querySelectorAll('button,input').forEach(x=>x.disabled=true);
    const {error:failure}=state.tab==='drivers'?await db.rpc('dashboard_save_attendance_driver_order',{p_driver_ids:driverIds(state.driverDraft),p_expected_revision:state.initial.driver_order_settings.revision}):state.tab==='shared'?await db.rpc('dashboard_save_attendance_board_groups',{p_groups:clean(state.draft),p_expected_revision:state.initial.revision}):await db.rpc('dashboard_save_attendance_columns',{p_service_date:state.date,p_counts:state.columns,p_expected_revision:state.initial.revision,p_expected_counts:counts(state.initial.groups)});
    if(failure)throw failure;
    const message=state.tab==='drivers'?'司機順序已儲存':state.tab==='shared'?'共用版型已儲存':'當日欄數已儲存';state.busy=false;
    // Each tab has its own explicit save; the other draft is not silently applied.
    if(state.tab==='shared')state.draft=copy(state.initial.catalog);else if(state.tab==='drivers')state.driverDraft=copy(state.initial.driver_order_settings.drivers);else state.columns=counts(state.initial.groups);
    state.review=false;close(true);await fetchBoard();notify(message);
   }
  }catch(e){if(state){state.busy=false;dialog.setAttribute('aria-busy','false');render();error(e.message||String(e));}else notify('設定已儲存，但出勤表重新載入失敗，請重新整理。');}
 }
 function close(force=false){
  if(!state||state.busy)return false;
  if(!force&&dirty()&&!confirm('尚有未儲存的表格設定，要放棄變更並返回出勤表嗎？'))return false;
  dialog.remove();dialog=null;state=null;document.body.style.overflow=previousOverflow;background.forEach(([el,inert])=>el.inert=inert);background=[];
  returnFocus?.focus();return true;
 }
 async function open(date){
  if(!finance()||state)return;
  const entry=document.getElementById('adjust-slots');if(entry)entry.disabled=true;
  try{
   const {data,error:failure}=await db.rpc('dashboard_get_attendance_board_settings',{p_date:date});if(failure)throw failure;
   if(!Array.isArray(data?.catalog)||!Array.isArray(data?.groups)||!data.used)throw Error('表格設定載入失敗，請重新整理。');
   if(boardDate!==date||!finance())return;
   state={date,initial:data,draft:copy(data.catalog),columns:counts(data.groups),driverDraft:copy(data.driver_order_settings?.drivers||[]),tab:'shared',review:false,busy:false};returnFocus=document.activeElement;
   dialog=document.createElement('section');dialog.id='board-settings1469';dialog.className='board-settings1469 open';dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-labelledby','board-settings-title');
   document.body.append(dialog);previousOverflow=document.body.style.overflow;document.body.style.overflow='hidden';
   background=[...document.querySelectorAll('.app-shell,.mobilebar')].map(el=>[el,el.inert]);background.forEach(([el])=>el.inert=true);
   dialog.addEventListener('click',e=>{const b=e.target.closest('[data-board-action]');if(b&&!b.disabled)action(b.dataset.boardAction,b.closest('[data-driver]')?.dataset.driver||b.closest('[data-group]')?.dataset.group);});
   dialog.addEventListener('input',e=>{const field=e.target.dataset.groupField;if(!field||state.busy)return;const g=state.draft.find(g=>g.key===e.target.closest('[data-group]')?.dataset.group);if(!g)return;g[field]=field==='default_slots'?Number(e.target.value):e.target.value;document.getElementById('board-preview-content').innerHTML=preview(previewGroups());error('');});
   let dragged=null;
   dialog.addEventListener('dragstart',e=>{if(!e.target.matches('.board-drag')||state.busy){e.preventDefault();return;}dragged=state.tab==='drivers'?e.target.closest('[data-driver]').dataset.driver:e.target.closest('[data-group]').dataset.group;e.dataTransfer.setData('text/plain',dragged);e.dataTransfer.effectAllowed='move';});
   dialog.addEventListener('dragover',e=>{if(dragged&&e.target.closest('.board-group-row,.board-driver-row1476'))e.preventDefault();});
   dialog.addEventListener('drop',e=>{const row=e.target.closest('.board-group-row,.board-driver-row1476'),target=state.tab==='drivers'?row?.dataset.driver:row?.dataset.group;if(!dragged||!target||state.busy)return;e.preventDefault();const list=state.tab==='drivers'?state.driverDraft:state.draft,key=state.tab==='drivers'?'id':'key',from=list.findIndex(g=>g[key]===dragged),to=list.findIndex(g=>g[key]===target);if(from!==to&&from>=0&&to>=0){list.splice(to,0,list.splice(from,1)[0]);render();if(state.tab==='drivers')focusDriver(dragged);}dragged=null;});
   dialog.addEventListener('dragend',()=>dragged=null);
   dialog.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();close();return;}
    if(e.target.matches('[role="tab"]')&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const tabs=['shared','daily',...(driverOrderAvailable()?['drivers']:[])],n=tabs.indexOf(state.tab);action(tabs[(n+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length]);return;}
    if(state.tab==='drivers'&&e.target.matches('.board-drag')&&['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();if(!state.busy)moveDriver(e.target.closest('[data-driver]').dataset.driver,e.key==='ArrowUp'?-1:1);return;}
    if(e.key==='Tab'){const nodes=[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),[tabindex="0"],summary')].filter(n=>n.getClientRects().length),first=nodes[0],last=nodes.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}
   });
   render();dialog.querySelector('#board-settings-close').focus();
  }catch(e){notify(e.message||'表格設定載入失敗，請重新整理。');}finally{if(entry)entry.disabled=false;}
 }
 window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue='';}});
 return {open,close};
})();
