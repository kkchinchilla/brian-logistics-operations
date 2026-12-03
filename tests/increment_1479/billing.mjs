// Real SQL payroll + production report/export code; fictional data only.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const require=createRequire(import.meta.url),pg=new PGlite();let checks=0;
globalThis.PayrollReconciliation1491=require('../../js/payroll-reconciliation-1491.js');
const decoder=require('../../js/payroll-server-1412.js'),{env}=require('../increment_1415/monthly-integration.cjs');
const q=async(sql,args)=>Object.values((await pg.query(sql,args)).rows[0])[0];
const actor=n=>pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(n)}',false);SET ROLE authenticated;`);
const service=()=>pg.exec('RESET ROLE;SET ROLE service_role;');
const directory=()=>q('SELECT dashboard_account_directory($1)',[id(1)]);
const setting=(enabled,date,revision,person=2,owner=1,name='測試主管')=>q('SELECT dashboard_account_save($1,$2,\'edit\',$3,\'dispatcher\',$4,$5,$6)',[id(owner),id(person),name,enabled,date,revision]);
const report=async(month='2020-01')=>{await actor(1);const b=await q('SELECT dashboard_get_calculated_payroll($1)',[month+'-01']);decoder.read(b,month);return b;};
const summary=b=>b.calculation.summaries.find(s=>s.driverId===id(2));
const ok=s=>{checks++;console.log('PASS:',s);};
const snapshots=()=>q(`SELECT jsonb_build_object('runs',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM runs t),'close',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM attendance_closeout_events t),'adjustments',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM payroll_adjustments t))`);
try{
 await pg.exec(setup());for(const n of ['1471','1473','1475','1476','1477','1478','1479'])await pg.exec(migration(n));await pg.exec(`UPDATE profiles SET display_name='測試主管' WHERE id='${id(2)}'`);await actor(1);
 await pg.exec("INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'BILL-TEST');INSERT INTO delivery_regions(id,name) VALUES(1,'測試區');INSERT INTO routes(id,route_name,temperature_zone,delivery_region_id) VALUES(1,'計費測試','常溫',1);INSERT INTO delivery_region_zone_rates(region_id,zone_name,delivery_fee) VALUES(1,'常溫',150);");
 await q("SELECT dashboard_save_rental_rate('2019-01-01',20,'synthetic',0)");
 for(const [kind,amount] of [['standby',100],['follow_along',200],['learning',50]])await q('SELECT dashboard_save_assignment_rate($1,$2,0)',[kind,amount]);
 const empty={kind:'empty',id:null,revision:0,observation_revision:0};
 for(const date of ['2019-12-31','2020-01-14','2020-01-15','2020-02-01']){
  await q("SELECT dashboard_save_day_plan($1,$2,'日配',1,1,1,false,'synthetic',null,null,0)",[date,id(2)]);
  for(const [kind,slot] of [['follow_along',1],['learning',2]])await q("SELECT dashboard_save_attendance_duty($1,$2,'OC',$3,$4,$5)",[date,id(2),slot,empty,{kind,note:'synthetic'}]);
  await q("SELECT dashboard_save_attendance_standby($1,$2,'鮮二',1,$3,$4)",[date,id(2),empty,{kind:'standby',note:'synthetic'}]);
  await pg.query('INSERT INTO payroll_adjustments(driver_id,service_date,category,amount,reason,recorded_by) VALUES($1,$2,\'allowance\',100,\'synthetic\',$3),($1,$2,\'deduction\',-30,\'synthetic\',$3)',[id(2),date,id(1)]);
 }
 await q("SELECT dashboard_close_attendance_through('2020-02-01','synthetic')");
 const before=await snapshots(),dec=await report('2019-12'),initial=await report();assert.equal(summary(initial).salary,1100);
 await service();let users=await directory();assert(users.every(u=>u.payroll_enabled&&u.payroll_revision===0&&u.payroll_history.length===0));
 ok('every existing account defaults to 是 without modifying operational records or existing payroll');
 await setting(false,'2020-01-15',0);users=await directory();const version=users.find(u=>u.id===id(2)).payroll_revision;
 const mixed=await report();assert.equal(summary(mixed).salary,550);assert.equal(summary(mixed).billingStatus,'mixed');
 assert.equal(summary(mixed).count,2);assert.equal(summary(mixed).standbyCount,2);assert.equal(summary(mixed).followAlongCount,2);assert.equal(summary(mixed).learningCount,2);assert.equal(summary(mixed).rentalCount,2);
 for(const [key,value] of Object.entries({variable:150,standbyPay:100,followAlongPay:200,learningPay:50,rentalDeduction:-20,adjustment:70}))assert.equal(summary(mixed)[key],value);
 const unpaid=mixed.calculation.lines.filter(l=>l.driverId===id(2)&&l.date==='2020-01-15');assert.equal(unpaid.length,7);assert(unpaid.every(l=>l.amount===0&&!l.payrollEnabled&&l.status==='不計費'&&l.payrollRevision===version));
 assert.deepEqual(mixed.finalized,initial.finalized);assert.deepEqual(mixed.adjustments,initial.adjustments);assert.deepEqual(await snapshots(),before);assert.deepEqual((await report('2019-12')).calculation,dec.calculation);
 ok('mid-month 否 excludes all six pay/deduction components from its effective date; earlier-month pay and every source/count remain unchanged');
 const feb=await report('2020-02');assert.equal(summary(feb).salary,0);assert.equal(summary(feb).billingStatus,'no');assert.equal(summary(feb).count,1);assert(summary(feb).salaryReady);
 const ui=env();ui.ctx.bundle=mixed;ui.ctx.serverCalculation=b=>b.calculation;
 ui.run(`month='2020-01';drivers=[{id:'${id(2)}',display_name:'測試主管',active:true}];`);await ui.run('loadMonth()');assert(ui.run('monthlyReady'));assert.equal(ui.run('displayed[0].adjustment'),70);
 assert(ui.element('#monthly-body').innerHTML.includes('部分計費'));assert(ui.element('#monthly-body').innerHTML.includes('<td>100</td><td>-30</td>'));
 await ui.run('exportCSV()');const csv=await ui.ctx.blobs.at(-1).text();assert(csv.includes('"部分計費"'));assert(csv.includes('"100","-30","70","150","100","200","50","-20","550"'));
 await ui.ctx.PayrollSettings1491.exportCSV();const reconciliationCSV=await ui.ctx.blobs.at(-1).text();assert(reconciliationCSV.includes('不計費'));assert(reconciliationCSV.includes('依生效日計費'));
 const detail=ui.ctx.PayrollSettings1491.detailHTML(id(2));assert(detail.includes('部分計費'));assert(detail.includes('2020-01-15 起'));assert(detail.includes('值班費用'));
 for(const alter of [b=>b.calculation.lines.find(l=>!l.payrollEnabled).amount=99,b=>b.calculation.lines[0].payrollEnabled=false,b=>b.calculation.summaries.find(s=>s.driverId===id(2)).billingStatus='no',b=>b.calculation.summaries.find(s=>s.driverId===id(2)).variable=999]){
  const copy=structuredClone(mixed);alter(copy);assert.throws(()=>decoder.read(copy,'2020-01'),/不一致/);
 }
 ok('monthly totals, salary detail and both CSV exports preserve unpaid counts and exclude unpaid money; inconsistent server payloads fail closed');
 await service();await assert.rejects(()=>setting(true,'2020-01-15',0,2,1,'不應寫入'),/已變更/);assert.equal((await directory()).find(u=>u.id===id(2)).display_name,'測試主管');
 for(const [date,rev] of [[null,version],['1899-12-31',version],['2020-02-30',version],['2020-01-15',null]])await assert.rejects(()=>setting(false,date,rev),/生效日|版本|date|range/);
 await assert.rejects(()=>setting(false,'2020-01-15',version,2,2),/Brian/);
 await setting(true,'2020-01-15',version);let rev=(await directory()).find(u=>u.id===id(2)).payroll_revision;
 assert.equal(summary(await report()).salary,1100);await service();await setting(false,'2020-01-15',rev);rev=(await directory()).find(u=>u.id===id(2)).payroll_revision;
 await setting(true,'2020-02-01',rev);rev=(await directory()).find(u=>u.id===id(2)).payroll_revision;
 assert.equal(summary(await report('2020-02')).salary,550);assert.equal(summary(await report()).salary,550);
 await service();await q('SELECT dashboard_account_apply($1,$2,\'edit\',\'測試主管\',\'dispatcher\')',[id(1),id(2)]);assert.equal((await directory()).find(u=>u.id===id(2)).payroll_revision,rev);
 await setting(false,'2020-02-01',rev);rev=(await directory()).find(u=>u.id===id(2)).payroll_revision;
 await setting(true,'2099-01-01',rev);const current=(await directory()).find(u=>u.id===id(2));assert.equal(current.payroll_enabled,false);assert(current.payroll_history.some(r=>r.enabled&&r.effective_from==='2099-01-01'));
 assert.equal(summary(await report('2020-02')).salary,0);assert.deepEqual((await report('2019-12')).calculation,dec.calculation);
 ok('same-date corrections keep audit versions, later re-enablement leaves earlier periods alone, future changes stay pending, and name-only edits preserve billing');
 await pg.exec('RESET ROLE;DELETE FROM delivery_region_zone_rates WHERE region_id=1;DELETE FROM duty_assignment_rates WHERE kind IN (\'learning\',\'follow_along\',\'standby\');DELETE FROM payroll_supplement_rates WHERE component=\'rental\';');
 const missing=await report('2020-02');assert.equal(summary(missing).salary,0);assert.deepEqual(summary(missing).issues,[]);assert.equal(summary(missing).count,1);
 ok('unpaid periods do not require irrelevant rates or block payroll with missing-rate warnings');
 await pg.exec(`RESET ROLE;INSERT INTO auth.users(id) VALUES('${id(20)}'),('${id(21)}');`);await service();
 await q('SELECT dashboard_account_apply($1,$2,\'create\',\'預設計費帳號\',\'driver\')',[id(1),id(20)]);
 await q('SELECT dashboard_account_save($1,$2,\'create\',\'不計費帳號\',\'driver\',false,\'2020-01-01\',0)',[id(1),id(21)]);
 users=await directory();assert.equal(users.find(u=>u.id===id(20)).payroll_enabled,true);assert.equal(users.find(u=>u.id===id(21)).payroll_enabled,false);
 const history=users.find(u=>u.id===id(2)).payroll_history;
 await q('SELECT dashboard_account_apply($1,$2,\'delete_requested\')',[id(1),id(2)]);await pg.exec(`RESET ROLE;UPDATE auth.users SET deleted_at=now() WHERE id='${id(2)}';`);await service();await q('SELECT dashboard_account_apply($1,$2,\'delete\')',[id(1),id(2)]);assert.deepEqual((await directory()).find(u=>u.id===id(2)).payroll_history,history);
 assert.equal(summary(await report('2020-02')).salary,0);assert.equal(summary(await report('2020-02')).count,1);assert.deepEqual(await snapshots(),before);
 ok('new accounts default to 是 or save explicit 否 atomically; deleting an account retains effective-date settings and attendance history');
 for(const n of [1,3]){
  await actor(n);await assert.rejects(()=>setting(false,'2020-01-01',0),/permission/);await assert.rejects(()=>q('SELECT * FROM private.account_payroll_versions'),/permission/);await assert.rejects(()=>q('SELECT private.account1479_save($1,$2,\'edit\',\'bad\',\'driver\',false,\'2020-01-01\',0)',[id(1),id(3)]),/permission/);
  if(n===3)await assert.rejects(()=>q("SELECT private.account1479_billing_rules('2020-01-01')"),/Brian/);
 }
 await pg.exec('RESET ROLE;SET ROLE anon;');await assert.rejects(()=>directory(),/permission/);await assert.rejects(()=>setting(false,'2020-01-01',0),/permission/);
 ok('billing writes remain service-only after verified Brian authorization; direct browser, driver and anonymous access cannot bypass it');
 console.log('RESULT: '+checks+' effective-date payroll checks passed');
}catch(e){console.error(e.message,e.where||'',e.stack);process.exitCode=1;}finally{await pg.close();}
