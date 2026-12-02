/* Read-only table metadata for the historical offline demonstration. */
(()=>{
 const previous=_testDB143.rpc,t=mock143.tables;
 _testDB143.rpc=async(fn,args)=>{
  if(fn==='dashboard_get_attendance_layout'){
   const groups=[['日配','日',2],['OC','OC',3],['鮮二','鮮二',3],['冷凍','冷凍',4],['低鮮','低鮮',4]].map(([key,prefix,base])=>({key,label:key,prefix,base,count:t.daily_attendance_slot_counts?.find(x=>x.service_date===args.p_date&&x.category===key)?.slot_count||base}));
   return {data:{groups,shared_groups:groups,revision:1,settings_available:false},error:null};
  }
  if(['dashboard_get_attendance_board_settings','dashboard_save_attendance_board_groups','dashboard_save_attendance_columns'].includes(fn))return {data:null,error:{message:'歷史離線展示保留原版型，表格設定請至目前版本驗收。'}};
  return previous(fn,args);
 };
})();
