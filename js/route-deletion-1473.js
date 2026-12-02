/* Route catalog deletion. Historical references stay readable; RPCs enforce Brian's identity. */
'use strict';
window.RouteDeletion1473=({client,allowed,onDeleted})=>{
 const $=id=>document.getElementById(id),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let available=true,dialog=null,selected=null,state=null,opener=null,busy=false,generation=0;
 const canDelete=()=>available&&allowed();
 const message=e=>/Failed to fetch|network|load failed/i.test(e?.message||'')?'目前無法連線，請重新檢查後再試。':e?.message||String(e);
 async function readRoutes(){
  const fields='id,route_name,active,temperature_zone,delivery_region_id';
  let result=await client.from('routes').select(fields+',deleted_at,deletion_revision').order('route_name');
  if(result.error&&typeof REVIEW_ROUTE_DELETION_COMPAT!=='undefined'&&REVIEW_ROUTE_DELETION_COMPAT&&['42703','PGRST204'].includes(result.error.code)){
   available=false;result=await client.from('routes').select(fields).order('route_name');
  }else if(!result.error)available=true;
  return result;
 }
 function close(){
  if(busy)return;generation++;dialog?.close();dialog?.remove();dialog=null;state=null;
  (opener?.isConnected?opener:$('route-search'))?.focus();
 }
 function render(){
  const r=state?.route||selected;
  $('route-delete-body1473').innerHTML=`<div class="route-delete-identity1473"><strong>${esc(r.route_name)}</strong><span>${esc(r.temperature_zone||'未設定溫層')}</span></div>`+(state?
   `<p>確認將此路線從路線列表移除？</p><div class="route-delete-impact1473"><div><span>路線列表與新增配送的選項</span><strong>移除</strong></div><div><span>既有趟次、出勤與報表</span><strong>保留</strong></div></div><p class="route-delete-help1473">已排定的 ${Number(state.counts.runs)} 筆趟次會保留，不會自動取消或更換路線。</p>${state.counts.templates?`<p class="route-delete-warning1473">${Number(state.counts.templates)} 份單日範本使用此路線，需更換路線後才能再次套用。</p>`:''}<p class="route-delete-help1473">刪除後無法從路線列表恢復。若只是暫時不使用，請取消並選擇「停用此路線」。</p>`:
   '<p class="route-delete-help1473">正在確認路線使用狀態…</p>');
  $('route-delete-confirm1473').hidden=!state;
  $('route-delete-confirm1473').disabled=!state;
 }
 async function complete(){
  const r=state?.route||selected;busy=false;close();
  await onDeleted(r);$('route-search')?.focus();
 }
 async function check(){
  const token=++generation;state=null;render();$('route-delete-error1473').textContent='';$('route-delete-recheck1473').hidden=true;
  try{
   const {data,error}=await client.rpc('dashboard_get_route_deletion',{p_route_id:selected.id});if(error)throw error;
   if(token!==generation||!dialog)return;
   if(!data?.route||String(data.route.id)!==String(selected.id)||!Number.isInteger(data.route.revision)||!data.counts||!Number.isInteger(data.counts.runs)||!Number.isInteger(data.counts.templates))throw Error('無法確認路線使用狀態，請重新檢查。');
   state=data;if(data.route.deleted){await complete();return;}render();
  }catch(e){if(token!==generation||!dialog)return;$('route-delete-error1473').textContent=message(e);$('route-delete-recheck1473').hidden=false;}
 }
 async function remove(){
  if(busy||!state||!canDelete())return;
  busy=true;dialog.setAttribute('aria-busy','true');dialog.querySelectorAll('button').forEach(b=>b.disabled=true);$('route-delete-error1473').textContent='';
  try{
   const {data,error}=await client.rpc('dashboard_delete_route',{p_route_id:state.route.id,p_expected_revision:state.route.revision});if(error)throw error;
   if(data?.deleted!==true)throw Error('無法確認刪除結果，請重新檢查。');
   await complete();
  }catch(e){
   if(!dialog)return;busy=false;dialog.setAttribute('aria-busy','false');dialog.querySelectorAll('button').forEach(b=>b.disabled=false);
   $('route-delete-error1473').textContent=message(e);$('route-delete-confirm1473').disabled=true;$('route-delete-recheck1473').hidden=false;
  }
 }
 function open(route,origin=document.activeElement){
  if(!canDelete()||!route||route.deleted_at||dialog)return;selected={...route};opener=origin;state=null;busy=false;
  dialog=document.createElement('dialog');dialog.id='route-delete1473';dialog.className='open';dialog.setAttribute('aria-labelledby','route-delete-title1473');
  dialog.innerHTML='<header><h2 id="route-delete-title1473">刪除路線</h2><button type="button" id="route-delete-x1473" aria-label="關閉刪除視窗">×</button></header><div id="route-delete-body1473"></div><p id="route-delete-error1473" role="alert"></p><footer><button type="button" id="route-delete-close1473" autofocus>取消</button><button type="button" id="route-delete-recheck1473" hidden>重新檢查</button><button type="button" class="route-delete-danger1473" id="route-delete-confirm1473" hidden>確認刪除</button></footer>';
  document.body.append(dialog);$('route-delete-close1473').onclick=close;$('route-delete-x1473').onclick=close;$('route-delete-recheck1473').onclick=check;$('route-delete-confirm1473').onclick=remove;
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});dialog.showModal();check();
 }
 return {canDelete,readRoutes,open};
};
