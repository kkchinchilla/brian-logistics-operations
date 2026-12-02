// Fictional browser fixture. Never connects to Supabase.
const fs=require('node:fs'),path=require('node:path');
module.exports=actor=>fs.readFileSync(path.join(__dirname,'../increment_1421/fixture.js'),'utf8')+`
 const f=attendanceFixture1421;f.state.actor=${JSON.stringify(actor)};
 f.tables.profiles.push({id:'owner',display_name:'測試管理員',role:'dispatcher',active:true});
 f.db.auth.getSession=async()=>({data:{session:{user:{id:f.state.actor}}}});
 f.tables.delivery_regions=[{id:1,name:'測試地區'}];f.tables.delivery_temperature_zones=[{name:'常溫'}];f.tables.delivery_region_zone_rates=[];f.tables.duty_assignment_rates=[];
 f.tables.routes=[{id:1,route_name:'測試既有配送路線',temperature_zone:'常溫',delivery_region_id:1,active:true,deletion_revision:0},{id:2,route_name:'測試未使用路線',temperature_zone:'常溫',delivery_region_id:1,active:true,deletion_revision:0},{id:3,route_name:'測試停用路線',temperature_zone:'常溫',delivery_region_id:1,active:false,deletion_revision:0},{id:4,route_name:'已刪除路線',temperature_zone:'常溫',delivery_region_id:1,active:false,deletion_revision:1,deleted_at:'2026-12-01'}];
 const originalFrom=f.db.from;f.db.from=table=>{
  const q=originalFrom(table),oldThen=q.then.bind(q);let fields='',payload=null;
  q.select=v=>{fields=v||'';return q;};q.update=p=>{payload=p;return q;};q.maybeSingle=()=>{q.one=true;return q;};
  q.then=async(resolve,reject)=>{
   if(f.state.missingColumns&&table==='routes'&&fields.includes('deleted_at'))return resolve({error:{code:'42703',message:'column does not exist'}});
   if(payload){const row=f.tables[table].find(v=>q.filters.every(([k,value])=>v[k]===value));Object.assign(row,payload);if(table==='routes')row.deletion_revision++;return resolve({data:null,error:null});}
   return oldThen(resolve,reject);
  };return q;
 };
 const originalRpc=f.db.rpc;f.db.rpc=async(name,args)=>{
  if(name==='dashboard_get_capabilities')return {data:{increment:'1.4.6',can_manage_finance:f.state.actor==='owner'}};
  if(name==='dashboard_get_route_deletion'||name==='dashboard_delete_route'){
   f.state.calls.push({rpc:name,args});if(f.state.actor!=='owner')return {error:{message:'只有 Brian 可以刪除路線'}};
   if(f.state.deleteHold&&name==='dashboard_delete_route')await f.state.deleteHold;
   if(f.state.deleteFailure&&name==='dashboard_delete_route')return {error:{message:'路線資料已變更，請重新檢查後再刪除'}};
   const r=f.tables.routes.find(x=>x.id===args.p_route_id);
   if(name==='dashboard_delete_route'){r.active=false;r.deleted_at='2026-12-02';return {data:{deleted:true,id:r.id}};}
   return {data:{route:{...r,revision:r.deletion_revision,deleted:!!r.deleted_at},counts:{runs:r.id===1?8:0,templates:r.id===1?2:0}}};
  }
  return originalRpc(name,args);
 };
 const db=f.db;
`;
