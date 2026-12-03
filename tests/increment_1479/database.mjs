// Fictional accounts and operational data, in a disposable database only.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const pg=new PGlite();let checks=0;
const q=async(sql,args)=>Object.values((await pg.query(sql,args)).rows[0])[0];
const actor=n=>pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(n)}',false);SET ROLE authenticated;`);
const ok=s=>{checks++;console.log('PASS:',s);};
const plan=(person,date,revision=0)=>q('SELECT dashboard_save_day_plan($1,$2,\'日配\',1,1,1,false,\'fictional\',null,null,$3)',[date,id(person),revision]);
const empty={kind:'empty',id:null,revision:0,observation_revision:0};
const snapshot=()=>q(`SELECT jsonb_build_object(
 'profiles',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM profiles t),
 'runs',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM runs t),
 'closeouts',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM attendance_closeout_events t),
 'layouts',(SELECT jsonb_agg(to_jsonb(t) ORDER BY event_id) FROM private.attendance_board_close_layouts t))`);
try{
 await pg.exec(setup());for(const n of ['1471','1473','1475','1476','1477','1478'])await pg.exec(migration(n));await actor(1);
 await pg.exec("INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'ROLE-TEST');INSERT INTO delivery_regions(id,name) VALUES(1,'測試區');INSERT INTO routes(id,route_name,temperature_zone,delivery_region_id) VALUES(1,'主管出勤測試','常溫',1);INSERT INTO delivery_region_zone_rates(region_id,zone_name,delivery_fee) VALUES(1,'常溫',150);");
 await plan(3,'2020-01-01');await q("SELECT dashboard_close_attendance_through('2020-01-01','synthetic')");
 await pg.exec('RESET ROLE');const before=await snapshot();await pg.exec(migration('1479'));assert.deepEqual(await snapshot(),before);await actor(1);
 const roster=await q('SELECT dashboard_get_assignment_accounts()');assert.deepEqual(roster.map(p=>p.id),[id(2),id(3),id(4)]);assert.equal(roster[0].role,'dispatcher');
 assert.deepEqual((await q("SELECT dashboard_get_attendance_layout('2098-01-01')")).driver_order,[id(3),id(4),id(2)]);
 assert.deepEqual((await q("SELECT dashboard_get_attendance_layout('2020-01-01')")).driver_order,[id(3),id(4)]);
 const order=await q("SELECT dashboard_get_attendance_board_settings('2098-01-01')");assert.equal(order.driver_order_settings.drivers.length,3);
 await q('SELECT dashboard_save_attendance_driver_order($1,1)',[[id(2),id(3),id(4)]]);
 await assert.rejects(()=>q('SELECT dashboard_save_attendance_driver_order($1,2)',[[id(1),id(3),id(4)]]),/名單已變更/);
 ok('supervisors join the assignable roster and row ordering; Brian is excluded; roles, existing runs and closed layouts are unchanged');
 await actor(2);assert.equal((await q('SELECT dashboard_get_capabilities()')).can_manage_finance,false);
 await plan(2,'2098-01-01');assert.equal(await q("SELECT driver_id FROM runs WHERE service_date='2098-01-01'"),id(2));
 await q('SELECT dashboard_save_day_template($1,$2,0)',[id(2),[]]);await q('SELECT dashboard_save_day_template($1,$2,1)',[id(2),[{category:'日配',slot_index:1,route_id:1,vehicle_id:1}]]);
 const batch=await q("SELECT dashboard_apply_day_template($1,2,ARRAY['2098-01-02'::date],$2,false,$3)",[id(2),{'2098-01-02':0},id(201)]);assert.deepEqual(batch.applied_dates,['2098-01-02']);
 await q("SELECT dashboard_save_extra_actual_trip('2098-01-03',$1,'日配',1,1,1,false,'synthetic',0,false)",[id(2)]);
 for(const [fn,slot,kind] of [['dashboard_save_attendance_duty',1,'learning'],['dashboard_save_attendance_standby',2,'standby']])await q(`SELECT ${fn}('2098-01-04',$1,'日配',$2,$3,$4)`,[id(2),slot,empty,{kind,note:'synthetic'}]);
 await q("SELECT dashboard_set_driver_leave('2098-01-05',$1,true,0)",[id(2)]);await assert.rejects(()=>plan(2,'2098-01-05',1),/休假|休/);
 ok('supervisors accept manual plans, empty/personal templates, batch application, extra trips, duty, standby and leave guards');
 await pg.exec(`INSERT INTO vehicle_owner_bindings(vehicle_id,driver_id,effective_from,note) VALUES(1,'${id(2)}','2098-01-01','synthetic');`);
 await plan(2,'2098-01-06');assert.equal(await q("SELECT is_rental FROM runs WHERE service_date='2098-01-06'"),false);
 for(const task of [()=>plan(1,'2098-01-07'),()=>q('SELECT dashboard_save_day_template($1,$2,0)',[id(1),[]]),()=>q("SELECT dashboard_save_attendance_duty('2098-01-07',$1,'日配',1,$2,$3)",[id(1),empty,{kind:'learning',note:'synthetic'}]),()=>pg.exec(`INSERT INTO runs(service_date,driver_id,route_id,vehicle_id) VALUES('2098-01-07','${id(1)}',1,1)`),()=>pg.exec(`INSERT INTO attendance_duty_entries(service_date,driver_id,kind,attendance_category,attendance_slot_index,note) VALUES('2098-01-07','${id(1)}','learning','日配',1,'synthetic')`)])await assert.rejects(task,/Brian|司機|主管|permission denied/);
 await pg.exec(`RESET ROLE;INSERT INTO auth.users(id) VALUES('${id(5)}');INSERT INTO profiles(id,display_name,role,active) VALUES('${id(5)}','停用主管','dispatcher',false);`);await actor(2);await assert.rejects(()=>plan(5,'2098-01-07'),/啟用/);
 await assert.rejects(()=>q("SELECT dashboard_get_calculated_payroll('2098-01-01')"),/Brian/);await assert.rejects(()=>q("SELECT dashboard_get_attendance_board_settings('2098-01-01')"),/Brian/);
 ok('actual-date vehicle binding logic is retained; inactive accounts and Brian cannot receive new assignments; supervisor finance permissions are unchanged');
 await actor(1);await q("SELECT dashboard_save_rental_rate('2098-01-01',20,'synthetic',0)");await q("SELECT dashboard_save_assignment_rate('learning',50,0)");await q("SELECT dashboard_save_assignment_rate('standby',100,0)");
 await q("SELECT dashboard_close_attendance_through('2098-01-06','synthetic')");
 const payroll=await q("SELECT dashboard_get_calculated_payroll('2098-01-01')"),summary=payroll.calculation.summaries.find(s=>s.driverId===id(2));
 assert.equal(summary.count,4);assert.equal(summary.learningCount,1);assert.equal(summary.standbyCount,1);assert.equal(summary.variable,600);assert.equal(summary.learningPay,50);assert.equal(summary.standbyPay,100);assert(!payroll.calculation.summaries.some(s=>s.driverId===id(1)));
 ok('supervisor assignments survive closing and participate in the existing payroll formula with their original account ID');
 for(const n of [3,5]){await actor(n);await assert.rejects(()=>q('SELECT dashboard_get_assignment_accounts()'),/主管|登入|權限/);await assert.rejects(()=>plan(3,'2098-02-01'),/主管|權限/);}
 await pg.exec("RESET ROLE;SELECT set_config('request.jwt.claim.sub','',false);SET ROLE anon;");await assert.rejects(()=>q('SELECT dashboard_get_assignment_accounts()'),/permission/);
 ok('driver, inactive and anonymous actors cannot use supervisor roster or scheduling endpoints');
 console.log('RESULT: '+checks+' supervisor attendance checks passed');
}catch(e){console.error(e.message,e.where||'');process.exitCode=1;}finally{await pg.close();}
