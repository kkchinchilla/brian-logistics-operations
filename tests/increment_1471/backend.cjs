const fs=require('node:fs'),path=require('node:path');
module.exports=actor=>fs.readFileSync(path.join(__dirname,'../increment_1421/fixture.js'),'utf8')+`
 const f=attendanceFixture1421;f.state.actor=${JSON.stringify(actor)};
 f.tables.profiles.push({id:'owner',display_name:'測試管理員',role:'dispatcher',active:true});
 f.db.auth.getSession=async()=>({data:{session:{user:{id:f.state.actor}}}});
 f.tables.vehicles=[{id:1,plate_number:'TEST-001',label:'有使用關聯',active:true,deletion_revision:0},{id:2,plate_number:'TEST-002',label:'保留歷史',active:true,deletion_revision:0},{id:3,plate_number:'TEST-003',label:'尚未使用',active:true,deletion_revision:0},{id:4,plate_number:'TEST-004',label:'暫時停用',active:false,deletion_revision:0},{id:5,plate_number:'DELETED-005',active:false,deleted_at:'2026-10-24'}];
 f.tables.vehicle_owner_bindings=[{id:1,vehicle_id:1,driver_id:'driver-one',effective_from:'2026-01-01',effective_to:null,note:''}];
 const oldFrom=f.db.from;f.db.from=table=>{
  const q=oldFrom(table),oldThen=q.then.bind(q);let selected='',payload=null,match=null;
  q.maybeSingle=()=>{q.one=true;return q;};q.select=fields=>{selected=fields||'';return q;};q.update=p=>{payload=p;return q;};q.match=m=>{match=m;return q;};
  q.then=async(resolve,reject)=>{
   if(f.state.missingColumns&&table==='vehicles'&&selected.includes('deleted_at'))return resolve({error:{code:'42703',message:'column does not exist'}});
   if(payload){f.state.calls.push({update:table,payload,match});Object.assign(f.tables[table].find(v=>v.id===match.id),payload);return resolve({data:null,error:null});}
   return oldThen(resolve,reject);
  };return q;
 };
 const original=f.db.rpc;f.db.rpc=async(name,args)=>{
  if(name==='dashboard_get_capabilities')return {data:{increment:'1.4.6',can_manage_finance:f.state.actor==='owner'}};
  if(name==='dashboard_get_day_template')return {data:{driver_id:args.p_driver_id,revision:0,rows:[]}};
  if(name==='dashboard_get_vehicle_deletion'||name==='dashboard_delete_vehicle'){
   f.state.calls.push({rpc:name,args});if(f.state.actor!=='owner')return {error:{message:'只有 Brian 可以刪除車輛'}};
   if(f.state.deleteHold)await f.state.deleteHold;
   if(f.state.deleteFailure)return {error:{message:'車輛資料已變更，請重新檢查後再刪除'}};
   const v=f.tables.vehicles.find(x=>x.id===args.p_vehicle_id);
   if(name==='dashboard_delete_vehicle'){v.active=false;v.deleted_at='2026-10-25';return {data:{deleted:true,id:v.id}};}
   const blocked=v.id===1;
   return {data:{vehicle:{...v,revision:v.deletion_revision,deleted:!!v.deleted_at},blocked,history_count:v.id===2?8:0,counts:{bindings:blocked?1:0,templates:blocked?1:0,records:blocked?2:0},items:blocked?[{kind:'bindings',source:'vehicle_owner_bindings',record_id:'1',driver_id:'driver-one',driver_name:'測試司機甲',service_date:'2026-01-01'},{kind:'templates',source:'driver_day_templates',record_id:'driver-two',driver_id:'driver-two',driver_name:'測試司機乙'},{kind:'records',source:'runs',record_id:'1',driver_id:'driver-one',driver_name:'測試司機甲',service_date:'2026-10-25'},{kind:'records',source:'expense_records',record_id:'2',driver_id:'driver-one',driver_name:'測試司機甲',service_date:'2026-10-25'}]:[]}};
  }
  return original(name,args);
 };
 const db=f.db;
`;
