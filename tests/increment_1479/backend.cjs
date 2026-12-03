// Fictional browser responses only. No live credentials or external service calls.
const base=require('../increment_1475/backend.cjs');
module.exports=actor=>base(actor)+`
(()=>{
 const f=attendanceFixture1421;
 f.tables.profiles.push({id:'inactive-supervisor',display_name:'停用主管',role:'dispatcher',active:false});
 f.tables.profiles.forEach(p=>Object.assign(p,{payroll_enabled:true,payroll_revision:0,payroll_history:[],phone:'886900000001',phone_confirmed:true,is_owner:p.id==='owner'}));
 Object.assign(f.tables.profiles.find(p=>p.id==='supervisor'),{payroll_enabled:false,payroll_revision:1,payroll_history:[{id:1,enabled:false,effective_from:'2026-12-01'}]});
 const rpc=f.db.rpc;f.db.rpc=async(name,args)=>{
  if(name==='dashboard_get_calculated_payroll'){
   const day=args.p_month.slice(0,7)+'-02',people=f.tables.profiles.filter(p=>p.id!=='owner'),billing_rules=[{id:1,account_id:'supervisor',enabled:false,effective_from:'2026-12-01'}];
   const dates=[{service_date:day,status:'finalized'}],deliveries=[{id:'run:1479',run_id:1479,driver_id:'supervisor',service_date:day,route_id:1,route_name_snapshot:'主管不計費測試',route_temperature_zone:'常溫',is_rental:false,finalized:true,close_event_id:1}];
   const summaries=people.map(p=>({driverId:p.id,name:p.display_name,billingStatus:p.id==='supervisor'?'no':'yes',count:p.id==='supervisor'?1:0,standbyCount:0,followAlongCount:0,learningCount:0,rentalCount:0,unknownRentalCount:0,variable:0,rentalDeduction:0,adjustment:0,standbyPay:0,followAlongPay:0,learningPay:0,basicSubtotal:0,salary:0,issues:[],knownItemsReady:true,salaryReady:true}));
   const lines=[{driverId:'supervisor',date:day,source:'run:1479',kind:'per_run',quantity:1,amount:0,closeEventId:1,routeId:1,routeName:'主管不計費測試',status:'不計費',payrollEnabled:false,payrollRevision:1,payrollEffectiveFrom:'2026-12-01'}];
   return {data:{version:1491,month:args.p_month,finalized:{version:147,month:args.p_month,deliveries,standby:[],special_work:[],attendance_records:[],original_runs:[],dates},billing_rules,route_rates:[],supplements:[],adjustments:[],expenses:[],calculation:{version:1479,engine:'database',month:args.p_month.slice(0,7),summaries,lines,issues:[],expenses:[],dates}}};
  }
  return rpc(name,args);
 };
 f.db.functions={invoke:async(name,{body})=>{
  f.state.calls.push({function:name,body:structuredClone(body)});
  if(body.action==='list')return {data:{users:structuredClone(f.tables.profiles),actor_id:f.state.actor}};
  if(body.action==='edit'){
   const p=f.tables.profiles.find(p=>p.id===body.user_id);
   if(f.state.billingFailure)return {error:{context:{json:async()=>({error:'計費設定已變更，請重新載入後再試'})}}};
   p.display_name=body.name;p.role=body.role;
   if(Object.hasOwn(body,'payroll_enabled')){
    p.payroll_revision++;p.payroll_history.push({id:p.payroll_revision,enabled:body.payroll_enabled,effective_from:body.payroll_effective_from});
    p.payroll_enabled=p.payroll_history.filter(r=>r.effective_from<='2026-12-03').sort((a,b)=>b.effective_from.localeCompare(a.effective_from)||b.id-a.id)[0]?.enabled??true;
   }
  }
  return {data:{ok:true,message:'帳號資料已更新。'}};
 }};
})();
`;
