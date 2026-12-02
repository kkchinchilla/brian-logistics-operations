/* Vehicle-only deletion UI. The database is authoritative for permission and usage. */
const VehicleDeletion1471=(()=>{
 let available=true,menu=null,menuAnchor=null,dialog=null,opener=null,state=null,selected=null,busy=false,generation=0;
 const allowed=()=>available&&finance();
 async function readVehicles(){
  try{const result=await rows('vehicles','id,plate_number,label,active,deleted_at,deletion_revision');available=true;return result;}
  catch(e){
   // The isolated reviewer database may still run its older schema. Never downgrade company access.
   if(typeof REVIEW_VEHICLE_DELETION_COMPAT!=='undefined'&&REVIEW_VEHICLE_DELETION_COMPAT&&['42703','PGRST204'].includes(e.code)){
    available=false;return rows('vehicles','id,plate_number,label,active');
   }
   throw e;
  }
 }
 function moreButton(v){return allowed()?`<button type="button" class="btn vehicle-more1471" data-vehicle-more="${v.id}" aria-label="${esc(v.plate_number)} 更多操作" aria-haspopup="menu" aria-expanded="false">⋯</button>`:'';}
 function closeMenu(restore=false){menu?.remove();menu=null;menuAnchor?.setAttribute('aria-expanded','false');if(restore)menuAnchor?.focus();menuAnchor=null;}
 function bindMenus(){closeMenu();document.querySelectorAll('[data-vehicle-more]').forEach(b=>b.onclick=()=>{
  if(menuAnchor===b){closeMenu(true);return;}closeMenu();if(!allowed())return;
  const v=vehicles.find(x=>String(x.id)===b.dataset.vehicleMore);if(!v||v.deleted_at)return;
  menuAnchor=b;b.setAttribute('aria-expanded','true');menu=document.createElement('div');menu.id='vehicle-menu1471';menu.setAttribute('role','menu');
  menu.innerHTML=`<div class="vehicle-menu-context1471">${esc(v.plate_number)}</div><button type="button" role="menuitem" class="vehicle-delete-item1471">刪除車輛</button><small>僅 Brian 可操作</small>`;
  document.body.append(menu);const r=b.getBoundingClientRect(),m=menu.getBoundingClientRect();
  menu.style.left=Math.max(12,Math.min(innerWidth-m.width-12,r.right-m.width))+'px';
  menu.style.top=Math.max(12,Math.min(innerHeight-m.height-12,r.bottom+6))+'px';
  menu.querySelector('button').onclick=()=>{const origin=menuAnchor;closeMenu();open(v,origin);};menu.querySelector('button').focus();
 });}
 document.addEventListener('pointerdown',e=>{if(menu&&!menu.contains(e.target)&&!menuAnchor?.contains(e.target))closeMenu();});
 document.addEventListener('keydown',e=>{if(!menu)return;if(e.key==='Escape'){e.preventDefault();closeMenu(true);}else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();menu.querySelector('button').focus();}else if(e.key==='Tab')closeMenu(true);});
 window.addEventListener('resize',()=>closeMenu());window.addEventListener('scroll',()=>closeMenu(),true);
 function addEditorAction(v){
  if(!allowed())return;
  $('#modal-fields').insertAdjacentHTML('beforeend','<p class="vehicle-help1471">停用後仍保留在車輛清單，可再次啟用。</p><section class="vehicle-delete-section1471"><div><strong>刪除車輛</strong><p>從清單移除，保留過往紀錄。</p></div><button type="button" class="btn vehicle-danger-text1471" id="vehicle-editor-delete1471">刪除車輛</button></section>');
  $('#vehicle-editor-delete1471').onclick=()=>{
   const dirty=chosen('plate')!==v.plate_number||chosen('vlabel')!==(v.label||'')||chosen('vactive')!==String(v.active);
   if(dirty&&!confirm('車輛資料尚未儲存。放棄這些修改並檢查刪除？'))return;
   closeModal();open(v,document.querySelector(`[data-v="${v.id}"]`));
  };
 }
 function close(){if(busy)return;generation++;dialog?.close();dialog?.remove();dialog=null;state=null;(opener?.isConnected?opener:$('#filter'))?.focus();}
 function errorText(e){return /Failed to fetch|network|load failed/i.test(e?.message||'')?'目前無法連線，請重新檢查刪除狀態後再試。':e?.message||String(e);}
 const sources={runs:'預排配送',daily_run_observations:'實際配送異動',daily_attendance_extra_trips:'未預排配送',trip_executions:'配送紀錄',attendance_records:'出勤紀錄',expense_records:'費用紀錄',v055_run_work:'特殊勤務',v05512_execution_attribution_corrections:'歸屬更正',attendance_change_requests:'待處理異動'};
 function recordLink(item){
  const q=new URLSearchParams();if(item.service_date)q.set('date',item.service_date);
  // A driver filter also finds actual-vehicle changes and legacy-only references.
  if(item.driver_name)q.set('q',item.driver_name);
  if(item.kind==='templates')q.set(item.driver_id?'template_driver':'template_id',item.driver_id||item.record_id);
  return 'ui-attendance.html?'+q;
 }
 function render(){
  if(!dialog)return;
  const v=state?.vehicle||selected;
  $('#vehicle-delete-title1471').textContent=state?.blocked?'暫時無法刪除此車輛':'刪除車輛';
  let body=`<div class="vehicle-identity1471"><strong>${esc(v.plate_number)}</strong><span>${esc(v.label||'未設定名稱／備註')}</span></div>`;
  if(!state)body+='<p class="vehicle-help1471">正在檢查車輛使用狀態…</p>';
  else if(state.blocked){
   body+='<p>請先處理以下使用關聯，再回來重新檢查。</p><div class="vehicle-dependencies1471">';
   for(const [key,label] of [['bindings','目前／未來綁定'],['templates','單日範本'],['records','未結案紀錄']]){
    const count=Number(state.counts[key]);if(!count)continue;
    body+=`<section><h3>${label}<span>${count} 筆</span></h3>`;
    if(key==='bindings')body+='<p class="vehicle-help1471">綁定截止日仍算有效。請先確認與調整綁定期間。</p><button type="button" class="btn" id="vehicle-resolve-binding1471">管理綁定</button>';
    else{
     body+='<ul>';
     for(const item of state.items.filter(x=>x.kind===key))body+=`<li><span>${esc(item.driver_name||(item.kind==='templates'?'共用範本':'司機'))} · ${esc(item.service_date||'單日範本')}<small>${esc(sources[item.source]||'排班範本')}${key==='records'?' #'+esc(item.record_id):''}</small></span><a class="btn" href="${esc(recordLink(item))}" target="_blank" rel="noopener">${key==='templates'?'開啟範本':'查看出勤'}<span class="vehicle-sr-only1471">（另開分頁）</span></a></li>`;
     body+='</ul>';
    }
    body+='</section>';
   }
   body+='</div><p class="vehicle-help1471">連結會另開出勤頁面。既有費用或更正紀錄也會列入檢查；完成當日結案後可重新檢查。</p>';
   if(Object.values(state.counts).reduce((a,b)=>a+Number(b),0)>state.items.length)body+='<p class="vehicle-help1471">明細最多顯示 200 筆；檢查涵蓋全部關聯紀錄。</p>';
  }else{
   body+='<p>確認將此車輛從車輛清單移除？</p><div class="vehicle-impact1471"><div><span>車輛清單與新的派車／綁定選項</span><strong>移除</strong></div><div><span>過往出勤、綁定與報表</span><strong>保留</strong></div></div>';
   body+=`<p class="vehicle-retain1471">${state.history_count?'此車輛有 '+Number(state.history_count)+' 筆過往關聯紀錄。':''}原車號及歷史資料會保留，司機帳號與報表金額不變。</p><p class="vehicle-help1471">若只是暫時不使用，請返回編輯並設為「停用」。</p>`;
  }
  $('#vehicle-delete-body1471').innerHTML=body;
  $('#vehicle-delete-confirm1471').hidden=!state||state.blocked;
  $('#vehicle-delete-confirm1471').disabled=!state;
  $('#vehicle-delete-recheck1471').hidden=!state?.blocked;
  $('#vehicle-resolve-binding1471')?.addEventListener('click',()=>{
   const id=selected.id;close();bindingHistory(id);
   $('#modal-fields').insertAdjacentHTML('beforeend',`<p class="vehicle-help1471">調整後可從車輛的「⋯」重新檢查刪除。</p><button class="btn" type="button" id="vehicle-return-delete1471">返回刪除檢查</button>`);
   $('#vehicle-return-delete1471').onclick=()=>{closeModal();open(vehicles.find(x=>x.id===id)||selected,$('#filter'));};
  });
 }
 async function check(){
  const token=++generation;state=null;render();$('#vehicle-delete-error1471').textContent='';$('#vehicle-delete-recheck1471').hidden=true;
  try{
   const {data,error}=await db.rpc('dashboard_get_vehicle_deletion',{p_vehicle_id:selected.id});if(error)throw error;
   if(token!==generation||!dialog)return;
   if(!data?.vehicle||!data.counts||!Array.isArray(data.items)||typeof data.blocked!=='boolean'||!Number.isInteger(data.vehicle.revision))throw Error('無法確認車輛使用狀態，請重新檢查。');
   if(data.vehicle.deleted){await complete(data.vehicle.plate_number+' 已刪除');return;}
   state=data;render();
  }catch(e){if(token!==generation||!dialog)return;$('#vehicle-delete-body1471 .vehicle-help1471')?.remove();$('#vehicle-delete-error1471').textContent=errorText(e);$('#vehicle-delete-recheck1471').hidden=false;}
 }
 async function complete(message){
  // Retain history in lookup data, while removing the deleted row even if refreshing fails.
  const v=vehicles.find(x=>x.id===selected.id);if(v){v.active=false;v.deleted_at=new Date().toISOString();}
  busy=false;close();renderVehicles();notify(message+'，過往紀錄已保留。');
  try{await reloadVehicles();}catch(e){notify(message+'。清單重新載入失敗，請重新整理：'+errorText(e));}finally{if(!dialog)$('#filter')?.focus();}
 }
 async function remove(){
  if(busy||!state||state.blocked||!allowed())return;
  busy=true;dialog.setAttribute('aria-busy','true');dialog.querySelectorAll('button').forEach(b=>b.disabled=true);$('#vehicle-delete-error1471').textContent='';
  try{
   const {data,error}=await db.rpc('dashboard_delete_vehicle',{p_vehicle_id:state.vehicle.id,p_expected_revision:state.vehicle.revision});if(error)throw error;if(data?.deleted!==true)throw Error('無法確認刪除結果，請重新檢查。');
   await complete(state.vehicle.plate_number+' 已刪除');
  }catch(e){
   busy=false;dialog.setAttribute('aria-busy','false');dialog.querySelectorAll('button').forEach(b=>b.disabled=false);
   $('#vehicle-delete-error1471').textContent=errorText(e);$('#vehicle-delete-confirm1471').disabled=true;$('#vehicle-delete-recheck1471').hidden=false;
  }
 }
 function open(v,origin=document.activeElement){
  if(!allowed()||!v||dialog)return;selected={...v};opener=origin;state=null;busy=false;
  dialog=document.createElement('dialog');dialog.id='vehicle-delete1471';dialog.className='open';dialog.setAttribute('aria-labelledby','vehicle-delete-title1471');
  dialog.innerHTML='<header><h2 id="vehicle-delete-title1471">刪除車輛</h2><button type="button" class="btn" id="vehicle-delete-x1471" aria-label="關閉刪除視窗">×</button></header><div id="vehicle-delete-body1471"></div><p id="vehicle-delete-error1471" role="alert"></p><footer><button type="button" class="btn" id="vehicle-delete-close1471" autofocus>取消</button><button type="button" class="btn" id="vehicle-delete-recheck1471" hidden>重新檢查</button><button type="button" class="btn vehicle-destructive1471" id="vehicle-delete-confirm1471" hidden>確認刪除</button></footer>';
  document.body.append(dialog);$('#vehicle-delete-x1471').onclick=close;$('#vehicle-delete-close1471').onclick=close;$('#vehicle-delete-recheck1471').onclick=check;$('#vehicle-delete-confirm1471').onclick=remove;
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();}});
  dialog.showModal();check();
 }
 return {readVehicles,moreButton,bindMenus,addEditorAction,open};
})();
