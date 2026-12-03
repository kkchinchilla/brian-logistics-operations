// Disposable database, fictional records and identities only.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const pg=new PGlite();let checks=0;
const q=async(sql,args)=>Object.values((await pg.query(sql,args)).rows[0])[0];
const actor=n=>pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(n)}',false);SET ROLE authenticated;`);
const ok=s=>{checks++;console.log('PASS:',s);};
const tables=['profiles','runs','attendance_driver_days','driver_day_templates','attendance_closeout_events','private.attendance_board_close_layouts','private.attendance_driver_order_versions','private.account_payroll_versions'];
const snapshot=async()=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,await q(`SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),'[]') FROM ${t} x`)])));
const plan=(person,date)=>q("SELECT dashboard_save_day_plan($1,$2,'日配',1,1,1,false,'Synthetic',null,null,0)",[date,id(person)]);
try{
 await pg.exec(setup());for(const n of ['1471','1473','1475','1476','1477','1478','1479','1481'])await pg.exec(migration(n));
 await pg.exec(`INSERT INTO auth.users(id) VALUES('${id(5)}');INSERT INTO profiles(id,display_name,role,active) VALUES('${id(5)}','Ordinary supervisor','dispatcher',true);`);
 await actor(1);await pg.exec("INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO delivery_regions(id,name) VALUES(1,'Synthetic');INSERT INTO routes(id,route_name,temperature_zone,delivery_region_id) VALUES(1,'Synthetic','常溫',1);INSERT INTO vehicles(id,plate_number) VALUES(1,'ROSTER-TEST');INSERT INTO delivery_region_zone_rates(region_id,zone_name,delivery_fee) VALUES(1,'常溫',150);");
 await plan(2,'2020-01-01');await q("SELECT dashboard_close_attendance_through('2020-01-01','Synthetic')");await plan(2,'2098-01-01');
 await q('SELECT dashboard_save_day_template($1,$2,0)',[id(2),[]]);
 await pg.exec(`RESET ROLE;INSERT INTO private.account_admin_members(account_id,reason) VALUES('${id(2)}','Synthetic promotion');UPDATE profiles SET can_manage_finance=true WHERE id='${id(2)}';`);
 const before=await snapshot();await actor(1);const payroll=await q("SELECT dashboard_get_calculated_payroll('2020-01-01')"),closed=await q("SELECT dashboard_get_attendance_layout('2020-01-01')");
 assert.equal(payroll.calculation.summaries.find(s=>s.driverId===id(2)).variable,150);
 await pg.exec('RESET ROLE');await pg.exec(migration('1482'));assert.deepEqual(await snapshot(),before);
 ok('migration preserves profiles, existing assignments, templates, closeouts, order revisions and billing records');
 for(const n of [1,2]){
  await actor(n);assert.equal((await q('SELECT dashboard_get_capabilities()')).can_manage_finance,true);
  const accounts=await q('SELECT dashboard_get_assignment_accounts()');assert.equal(accounts.find(a=>a.id===id(2)).is_admin,true);assert.equal(accounts.find(a=>a.id===id(5)).is_admin,false);
  assert.deepEqual(accounts.filter(a=>!a.is_admin).map(a=>a.id),[id(3),id(4),id(5)]);
  const settings=await q("SELECT dashboard_get_attendance_board_settings('2098-01-02')"),order=settings.driver_order_settings;
  assert.deepEqual(order.drivers.map(d=>d.id).sort(),[id(3),id(4),id(5)]);
  assert.deepEqual((await q("SELECT dashboard_get_attendance_layout('2098-01-02')")).driver_order.sort(),[id(3),id(4),id(5)]);
  await assert.rejects(()=>q('SELECT dashboard_save_attendance_driver_order($1,$2)',[[id(2),id(3),id(4),id(5)],order.revision]),/名單已變更/);
  await q('SELECT dashboard_save_attendance_driver_order($1,$2)',[order.drivers.map(d=>d.id),order.revision]);
  assert.deepEqual(await q("SELECT dashboard_get_calculated_payroll('2020-01-01')"),payroll);
  assert.deepEqual(await q("SELECT dashboard_get_attendance_layout('2020-01-01')"),closed);
 }
 ok('both admins manage attendance but are excluded as participants; historical report amounts and frozen layouts remain identical');
 const empty={kind:'empty',id:null,revision:0,observation_revision:0};
 for(const person of [1,2])for(const task of [
  ()=>plan(person,'2098-01-03'),
  ()=>q('SELECT dashboard_save_day_template($1,$2,0)',[id(person),[]]),
  ()=>q("SELECT dashboard_save_attendance_duty('2098-01-03',$1,'日配',1,$2,$3)",[id(person),empty,{kind:'learning',note:'Synthetic'}]),
  ()=>q("SELECT dashboard_save_attendance_standby('2098-01-03',$1,'日配',1,$2,$3)",[id(person),empty,{kind:'standby',note:'Synthetic'}]),
  ()=>q("SELECT dashboard_save_extra_actual_trip('2098-01-03',$1,'日配',1,1,1,false,'Synthetic',0,false)",[id(person)]),
  ()=>pg.query("INSERT INTO runs(service_date,driver_id,route_id,vehicle_id) VALUES('2098-01-03',$1,1,1)",[id(person)])
 ])await assert.rejects(task,/管理員|司機|主管/);
 ok('attendance saves, templates, duties, standby, extra trips and direct run inserts reject both administrators');
 await actor(5);await plan(5,'2098-01-04');assert.equal((await q('SELECT dashboard_get_capabilities()')).can_manage_finance,false);await assert.rejects(()=>q("SELECT dashboard_get_attendance_board_settings('2098-01-04')"),/管理員|Brian/);
 await actor(1);await plan(3,'2098-01-05');
 await pg.exec(`RESET ROLE;UPDATE profiles SET active=false,can_manage_finance=false WHERE id='${id(2)}'`);
 assert.equal(await q('SELECT private.attendance1482_is_participant($1)',[id(2)]),false);
 await actor(1);assert.equal((await q('SELECT dashboard_get_assignment_accounts()')).find(a=>a.id===id(2)).is_admin,true);
 await actor(3);await assert.rejects(()=>q('SELECT dashboard_get_assignment_accounts()'),/主管|權限/);
 ok('ordinary supervisors and drivers retain assignment behavior; an inactive admin stays excluded and driver access stays restricted');
 console.log(`RESULT: ${checks} administrator attendance database groups passed`);
}catch(e){console.error(e.message,e.where||'');process.exitCode=1;}finally{await pg.close();}
