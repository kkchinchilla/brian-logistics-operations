// Synthetic-only extension of the accepted attendance fixture.
const base=require('../increment_1475/backend.cjs');
module.exports=actor=>base(actor)+`
(()=>{
 const f=attendanceFixture1421;
 f.tables.profiles.push({id:'retained-driver',display_name:'測試停用司機',role:'driver',active:false});
 f.tables.runs.push({id:96,driver_id:'retained-driver',service_date:'2026-10-25',route_id:1,vehicle_id:1,status:'assigned',attendance_category:'日配',attendance_slot_index:1});
 for(let n=4;n<=15;n++)f.tables.profiles.push({id:'extra-'+n,display_name:'測試司機 '+n,role:'driver',active:true});
 f.state.driverOrder=f.tables.profiles.filter(d=>d.role==='driver').map(d=>d.id);f.state.closedOrder=[...f.state.driverOrder];f.state.driverRevision=1;f.state.closed=false;
 const original=f.db.rpc;
 f.db.rpc=async(name,args)=>{
  if(name==='dashboard_get_attendance_day_state')return {data:{closed:f.state.closed,closed_at:f.state.closed?'2026-10-25':null}};
  if(name==='dashboard_get_attendance_layout'){
   const r=await original(name,args);r.data.driver_order=f.state.closed?f.state.closedOrder:f.state.driverOrder;r.data.closed=f.state.closed;return r;
  }
  if(name==='dashboard_get_attendance_board_settings'){
   const r=await f.db.rpc('dashboard_get_attendance_layout',{p_date:args.p_date});
   return {data:{...r.data,catalog:r.data.groups.map(g=>({...g,default_slots:g.base,active:true})),used:{},driver_order_settings:f.state.oldOrderSchema?undefined:{revision:f.state.driverRevision,drivers:f.state.driverOrder.map(id=>{const d=f.tables.profiles.find(x=>x.id===id);return {id,label:d.display_name,active:d.active};})}}};
  }
  if(name==='dashboard_save_attendance_driver_order'){
   f.state.calls.push({rpc:name,args});if(f.state.orderHold)await f.state.orderHold;
   if(f.state.actor!=='owner')return {error:{message:'只有 Brian 可以調整司機順序'}};
   if(f.state.orderFailure||args.p_expected_revision!==f.state.driverRevision)return {error:{message:'司機順序已變更，請重新載入後再試'}};
   f.state.driverOrder=[...args.p_driver_ids];f.state.driverRevision++;return {data:{revision:f.state.driverRevision}};
  }
  return original(name,args);
 };
})();
`;
