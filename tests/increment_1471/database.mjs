import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {setup,migration,id} from './setup.mjs';
const pg=new PGlite();let checks=0;
const scalar=async(sql,args)=>Object.values((await pg.query(sql,args)).rows[0])[0];
const actor=n=>pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(n)}',false);SET ROLE authenticated;`);
const ok=name=>{checks++;console.log('PASS:',name);};
const state=v=>scalar('SELECT dashboard_get_vehicle_deletion($1)',[v]);
const remove=(v,r=0)=>scalar('SELECT dashboard_delete_vehicle($1,$2)',[v,r]);
try{
 await pg.exec(setup());await actor(2);
 await pg.exec("INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO delivery_regions(id,name) VALUES(1,'Synthetic');INSERT INTO routes(id,route_name,temperature_zone,delivery_region_id) VALUES(1,'Synthetic route','常溫',1);INSERT INTO vehicles(id,plate_number) SELECT n,'TEST-'||n FROM generate_series(1,30) n;");
 const before=await scalar('SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM vehicles v');
 await pg.exec('RESET ROLE');await pg.exec(migration('1471'));await actor(1);
 assert.deepEqual(await scalar("SELECT jsonb_agg(to_jsonb(v)-'deleted_at'-'deleted_by'-'deletion_revision' ORDER BY id) FROM vehicles v"),before);ok('migration does not change existing vehicle fields');
 assert.equal((await state(1)).blocked,false);assert.equal((await remove(1)).deleted,true);assert.equal((await remove(1)).already_deleted,true);
 const deleted=await scalar('SELECT to_jsonb(v) FROM vehicles v WHERE id=1');assert.equal(deleted.active,false);assert.equal(deleted.deleted_by,id(1));assert.equal(deleted.plate_number,'TEST-1');ok('unused vehicle deleted logically; original identity and actor retained; retry idempotent');
 await actor(2);
 for(const fn of [()=>state(2),()=>remove(2),()=>scalar('SELECT private.vehicle1471_delete(2,0)'),()=>pg.exec('DELETE FROM vehicles WHERE id=2'),()=>pg.exec('UPDATE vehicles SET deleted_at=now() WHERE id=2'),()=>pg.exec('UPDATE vehicles SET deletion_revision=4 WHERE id=2'),()=>pg.exec("INSERT INTO vehicles(plate_number,deleted_by,deleted_at,active) VALUES('FORGED','"+id(2)+"',now(),false)")])await assert.rejects(fn,/Brian|permission/);
 await pg.exec("UPDATE vehicles SET label='edited',active=false WHERE id=2;INSERT INTO vehicles(id,plate_number,label) VALUES(31,'NORMAL','supervisor can add');");
 await assert.rejects(()=>pg.exec('UPDATE vehicles SET active=true WHERE id=1'),/已刪除/);ok('supervisor keeps normal edits/inserts but cannot bypass deletion authorization');
 await actor(3);await assert.rejects(()=>state(2),/Brian/);await assert.rejects(()=>remove(2),/Brian/);
 await pg.exec("RESET ROLE;SELECT set_config('request.jwt.claim.sub','',false);SET ROLE anon;");await assert.rejects(()=>remove(2),/permission/);ok('driver and anonymous deletion denied');
 await actor(1);await assert.rejects(()=>remove(2,0),/已變更/);await remove(2,1);ok('stale vehicle revision cannot delete recently edited identity');
 await actor(2);
 await pg.query("INSERT INTO vehicle_owner_bindings(driver_id,vehicle_id,effective_from,effective_to) VALUES($1,3,(now() AT TIME ZONE 'Asia/Taipei')::date,(now() AT TIME ZONE 'Asia/Taipei')::date),($1,4,'2099-01-01',null)",[id(3)]);
 await scalar('SELECT dashboard_save_day_template($1,$2,0)',[id(3),[{category:'日配',slot_index:1,route_id:1,vehicle_id:5}]]);
 await pg.query("INSERT INTO runs(id,service_date,route_id,driver_id,vehicle_id,attendance_category,attendance_slot_index) VALUES(6,'2098-01-01',1,$1,6,'日配',1)",[id(3)]);
 await scalar("SELECT dashboard_save_extra_actual_trip('2098-01-02',$1,'日配',1,1,7,false,'synthetic',0,false)",[id(3)]);
 await actor(1);
 for(const [v,key] of [[3,'bindings'],[4,'bindings'],[5,'templates'],[6,'records'],[7,'records']]){
  const s=await state(v);assert(s.blocked);assert(s.counts[key]>0);await assert.rejects(()=>remove(v),/使用關聯/);
 }
 ok('inclusive binding end, future binding, templates, open planned and extra trips block deletion');
 await pg.query("INSERT INTO attendance_records(service_date,driver_id,entry_type,vehicle_id,note) VALUES('2098-02-01',$1,'other',11,'synthetic')",[id(3)]);
 await pg.query("INSERT INTO expense_records(service_date,driver_id,vehicle_id,category,amount,description) VALUES('2098-02-01',$1,12,'parking',10,'synthetic')",[id(3)]);
 for(const [v,source] of [[11,'attendance_records'],[12,'expense_records']]){assert((await state(v)).items.some(x=>x.source===source));await assert.rejects(()=>remove(v),/使用關聯/);}
 await assert.rejects(()=>pg.query("INSERT INTO expense_records(service_date,driver_id,vehicle_id,category,amount,description) VALUES('2098-02-01',$1,1,'parking',10,'synthetic')",[id(3)]),/已刪除/);
 ok('legacy attendance and expenses block deletion; new expenses cannot reference deleted vehicles');
 await actor(2);
 await pg.query("INSERT INTO runs(id,service_date,route_id,driver_id,vehicle_id,attendance_category,attendance_slot_index) VALUES(8,'2020-01-01',1,$1,8,'日配',1)",[id(3)]);
 await pg.query("INSERT INTO vehicle_owner_bindings(driver_id,vehicle_id,effective_from,effective_to) VALUES($1,8,'2019-01-01','2019-12-31')",[id(3)]);
 await scalar("SELECT dashboard_close_attendance_through('2020-01-01','synthetic close')");
 const oldRuns=await scalar('SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM runs r WHERE vehicle_id=8');
 const oldBindings=await scalar('SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM vehicle_owner_bindings b WHERE vehicle_id=8');
 await actor(1);const payroll=await scalar("SELECT dashboard_get_calculated_payroll('2020-01-01')");
 assert.equal((await state(8)).blocked,false);assert((await state(8)).history_count>0);await remove(8);
 assert.deepEqual(await scalar('SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM runs r WHERE vehicle_id=8'),oldRuns);
 assert.deepEqual(await scalar('SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM vehicle_owner_bindings b WHERE vehicle_id=8'),oldBindings);
 assert.deepEqual((await scalar("SELECT dashboard_get_calculated_payroll('2020-01-01')")).calculation,payroll.calculation);
 assert.equal(await scalar('SELECT v.plate_number FROM runs r JOIN vehicles v ON v.id=r.vehicle_id WHERE r.id=8'),'TEST-8');ok('closed attendance, historic bindings, vehicle labels and payroll unchanged after deletion');
 await actor(2);await scalar("SELECT dashboard_reopen_attendance_date('2020-01-01','synthetic reopen')");
 await scalar("SELECT dashboard_close_attendance_through('2020-01-01','synthetic reclose')");ok('deleted historic vehicle does not prevent reopening and reclosing retained attendance');
 await assert.rejects(()=>pg.query("INSERT INTO runs(service_date,route_id,driver_id,vehicle_id,attendance_category,attendance_slot_index) VALUES('2098-01-03',1,$1,1,'日配',1)",[id(3)]),/已刪除|停用/);
 await assert.rejects(()=>pg.query("INSERT INTO vehicle_owner_bindings(driver_id,vehicle_id,effective_from) VALUES($1,1,'2098-01-01')",[id(3)]),/已刪除|停用/);
 await assert.rejects(()=>scalar('SELECT dashboard_save_day_template($1,$2,0)',[id(4),[{category:'日配',slot_index:1,route_id:1,vehicle_id:1}]]),/已刪除|啟用|停用|每趟/);
 ok('cached clients cannot create assignments, bindings or templates with deleted vehicles');
 await pg.exec("UPDATE routes SET default_start_time='07:00',default_end_time='08:00' WHERE id=1");
 await pg.query("INSERT INTO runs(id,service_date,route_id,driver_id,vehicle_id,attendance_category,attendance_slot_index) VALUES(13,'2020-01-03',1,$1,13,'日配',1)",[id(3)]);
 const work=await scalar("INSERT INTO v055_run_work(run_id,service_date,kind,driver_id,vehicle_id,replacement_payee,note) VALUES(13,'2020-01-03','breakdown_replacement',$1,14,'both','synthetic legacy replacement') RETURNING id",[id(4)]);
 // Seed a retained completion from before 1.4.21 revoked driver writes.
 await pg.exec('RESET ROLE');await pg.query("INSERT INTO v055_driver_work_completions(work_id,driver_id,completion_note) VALUES($1,$2,'synthetic historical completion')",[work,id(4)]);
 await actor(2);await scalar('SELECT v055_finalize_replacement($1)',[work]);
 // Reproduce a retained pre-reconciliation snapshot. Only this disposable fixture
 // bypasses the old immutability trigger while seeding; the new guards stay enabled.
 await pg.exec('RESET ROLE;ALTER TABLE trip_executions DISABLE TRIGGER attendance_review_guard');
 await pg.query('UPDATE trip_executions SET driver_id=$1,vehicle_id=13 WHERE run_id=13',[id(3)]);
 await pg.exec('ALTER TABLE trip_executions ENABLE TRIGGER attendance_review_guard');
 await actor(1);
 assert((await state(14)).items.some(x=>x.source==='v055_run_work'));assert((await state(13)).items.some(x=>x.source==='trip_executions'));
 await scalar("SELECT dashboard_close_attendance_through('2020-01-03','synthetic close')");await remove(13);await remove(14);
 await scalar("SELECT dashboard_reopen_attendance_date('2020-01-03','synthetic correction after deletion')");
 const correction=await scalar("SELECT v05512_reconcile_replacement_execution($1,'synthetic historical correction')",[work]);assert.equal(correction.state,'corrected');
 assert.equal(await scalar('SELECT vehicle_id FROM trip_executions WHERE run_id=13'),14);
 ok('legacy work/executions block while open; retained replacement reconciliation still works after deletion');
 // Catalog completeness: every vehicle FK is guarded and scanned; JSON templates have their own guard.
 await pg.exec('RESET ROLE');
 const missing=await scalar("SELECT count(*)::int FROM pg_constraint c WHERE c.contype='f' AND c.confrelid='public.vehicles'::regclass AND NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.conrelid AND t.tgname='aab_vehicle1471_reference')");
 assert.equal(missing,0);ok('every vehicle foreign-key source participates in deletion protection');
 console.log('RESULT: '+checks+' vehicle deletion database checks passed');
}catch(e){console.error('FAIL:',e.message,e.where||'');process.exitCode=1;}finally{await pg.close();}
