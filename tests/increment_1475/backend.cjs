// Fictional attendance/template fixture, no external network.
const base=require('../increment_1473/backend.cjs');
module.exports=actor=>base(actor)+`
(()=>{
 const f=attendanceFixture1421;
 f.tables.routes=[{id:1,route_name:'常溫測試路線',temperature_zone:'常溫',active:true},{id:2,route_name:'冷凍測試路線',temperature_zone:'冷凍',active:true},{id:3,route_name:'常溫另一條路線',temperature_zone:'常溫',active:true},{id:4,route_name:'停用常溫路線',temperature_zone:'常溫',active:false}];
 f.tables.driver_day_templates=[{driver_id:'driver-one',rows:[{category:'日配',slot_index:1,route_id:1,vehicle_id:1}],revision:1}];
 const from=f.db.from;f.db.from=table=>{const q=from(table);q.is=(k,v)=>q.eq(k,v);return q;};
 const rpc=f.db.rpc;f.db.rpc=async(name,args)=>{
  if(name==='dashboard_get_attendance_layout'){
   const r=await rpc(name,args);r.data.groups[0].label='常溫';r.data.groups[2].label='沒有對應溫層';return r;
  }
  if(name==='dashboard_get_schedule_month'){
   const [y,m]=args.p_month.split('-').map(Number),days=new Date(y,m,0).getDate();
   return {data:Array.from({length:days},(_,i)=>({date:args.p_month.slice(0,8)+String(i+1).padStart(2,'0'),closed:false,is_leave:false,has_runs:false,revision:0}))};
  }
  if(['dashboard_save_shared_day_template','dashboard_save_day_template'].includes(name)){
   f.state.calls.push({rpc:name,args});if(f.state.templateHold)await f.state.templateHold;
   if(f.state.templateFailure)return {error:{message:'範本已被其他人更新，請重新載入'}};
   const shared=name.includes('shared'),old=f.tables.driver_day_templates.find(t=>shared?t.id===args.p_id:t.driver_id===args.p_driver_id);
   const data={...(old||{}),...(shared?{id:args.p_id,name:args.p_name,driver_id:null}:{driver_id:args.p_driver_id}),rows:args.p_rows,revision:(old?.revision||0)+1};
   if(old)Object.assign(old,data);else f.tables.driver_day_templates.push(data);return {data};
  }
  if(['dashboard_apply_shared_day_template','dashboard_apply_day_template'].includes(name)){
   f.state.calls.push({rpc:name,args});return {data:{applied_dates:args.p_dates,skipped:[]}};
  }
  return rpc(name,args);
 };
})();
`;
