// Disposable database only. No production identities, routes or assignments.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const pg=new PGlite();let checks=0;
const scalar=async(s,a)=>Object.values((await pg.query(s,a)).rows[0])[0];
const actor=n=>pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(n)}',false);SET ROLE authenticated;`);
const state=r=>scalar('SELECT dashboard_get_route_deletion($1)',[r]);
const remove=(r,v=0)=>scalar('SELECT dashboard_delete_route($1,$2)',[r,v]);
const ok=n=>{checks++;console.log('PASS:',n);};
try{
 await pg.exec(setup());await pg.exec(migration('1471'));await actor(2);
 await pg.exec("INSERT INTO delivery_regions(id,name) VALUES(1,'Synthetic');INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'TEST-ONLY');INSERT INTO routes(id,route_name,temperature_zone,delivery_region_id) SELECT n,'Synthetic route '||n,'常溫',1 FROM generate_series(1,6) n;UPDATE routes SET active=false WHERE id=3;");
 // Retained incomplete route from an earlier release. Bypass its old validation
 // only while seeding this disposable pre-migration fixture.
 await pg.exec("RESET ROLE;ALTER TABLE routes DISABLE TRIGGER route_validate_v05;UPDATE routes SET temperature_zone=null,active=false WHERE id=4;ALTER TABLE routes ENABLE TRIGGER route_validate_v05;");
 const before=await scalar('SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM routes r');
 await pg.exec(migration('1473'));await actor(1);
 assert.deepEqual(await scalar("SELECT jsonb_agg(to_jsonb(r)-'deleted_at'-'deleted_by'-'deletion_revision' ORDER BY id) FROM routes r"),before);
 ok('additive migration preserves every existing route field');
 for(const n of [2,3]){
  await actor(n);
  for(const fn of [()=>state(2),()=>remove(2),()=>scalar('SELECT private.route1473_delete(2,0)')])await assert.rejects(fn,/Brian/);
 }
 await actor(2);
 for(const s of ['DELETE FROM routes WHERE id=2','UPDATE routes SET deleted_at=now() WHERE id=2','UPDATE routes SET deletion_revision=9 WHERE id=2',`INSERT INTO routes(route_name,temperature_zone,deleted_by) VALUES('Forged','常溫','${id(2)}')`])await assert.rejects(()=>pg.exec(s),/permission/);
 await pg.exec("UPDATE routes SET route_name='Supervisor edit' WHERE id=5;INSERT INTO routes(id,route_name,temperature_zone) VALUES(7,'Supervisor create','常溫')");
 await pg.exec("RESET ROLE;SELECT set_config('request.jwt.claim.sub','',false);SET ROLE anon;");await assert.rejects(()=>remove(2),/permission/);
 await actor(1);await assert.rejects(()=>pg.exec('DELETE FROM routes WHERE id=2'),/permission/);
 ok('Brian-only RPCs; supervisor retains ordinary editing; direct deletion/metadata bypass denied');
 for(const r of [2,3,4])assert.equal((await remove(r)).deleted,true);
 assert.equal((await remove(2)).already_deleted,true);assert.equal(await scalar('SELECT deleted_by FROM routes WHERE id=2'),id(1));
 assert.equal(await scalar('SELECT count(*)::int FROM routes WHERE id IN (2,3,4) AND NOT active AND deleted_at IS NOT NULL'),3);
 await assert.rejects(()=>remove(5),/已變更/);await remove(5,1);
 await assert.rejects(()=>pg.exec('UPDATE routes SET active=true WHERE id=2'),/已刪除/);
 await assert.rejects(()=>pg.exec("UPDATE routes SET route_name='Overwrite history' WHERE id=2"),/已刪除/);
 ok('active, inactive and incomplete routes can be deleted; stale revisions fail; identity retained and not reactivated');
 await actor(2);
 await pg.query("INSERT INTO runs(id,service_date,route_id,driver_id,vehicle_id,attendance_category,attendance_slot_index) VALUES(10,'2098-01-01',1,$1,1,'日配',1),(11,'2020-01-01',1,$1,1,'日配',1)",[id(3)]);
 await scalar('SELECT dashboard_save_day_template($1,$2,0)',[id(3),[{category:'日配',slot_index:1,route_id:1,vehicle_id:1}]]);
 await scalar("SELECT dashboard_save_extra_actual_trip('2098-01-02',$1,'日配',1,1,1,false,'synthetic',0,false)",[id(3)]);
 await actor(1);
 await pg.query("INSERT INTO attendance_records(service_date,driver_id,entry_type,route_id,vehicle_id,note) VALUES('2020-01-01',$1,'other',1,1,'synthetic')",[id(3)]);
 await actor(1);
 await pg.query("INSERT INTO payroll_rules(driver_id,component,route_id,amount,effective_from,explanation) VALUES($1,'per_run',1,10,'2019-01-01','Synthetic test only')",[id(3)]);
 // Seed a retained mapping without invoking the unrelated legacy audit trigger,
 // whose polymorphic record fields are not supported by this baseline fixture.
 await pg.exec("RESET ROLE;ALTER TABLE report_route_mappings DISABLE TRIGGER report_route_mappings_audit;INSERT INTO report_route_mappings(route_id,work_bucket,work_code,approved,explanation) VALUES(1,'delivery','TEST',true,'Synthetic test only');ALTER TABLE report_route_mappings ENABLE TRIGGER report_route_mappings_audit");await actor(1);
 await scalar("SELECT dashboard_close_attendance_through('2020-01-01','synthetic close')");
 const preserved=['runs','daily_attendance_extra_trips','attendance_records','payroll_rules','report_route_mappings','driver_day_templates'];
 const snapshot={};for(const table of preserved)snapshot[table]=await scalar(`SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM ${table} t`);
 const payroll=await scalar("SELECT dashboard_get_calculated_payroll('2020-01-01')");
 assert(payroll.finalized.deliveries.some(x=>x.route_id===1),'preservation check includes an actual finalized delivery');
 const s=await state(1);assert.equal(s.counts.runs,2);assert.equal(s.counts.templates,1);await remove(1);
 for(const table of preserved)assert.deepEqual(await scalar(`SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM ${table} t`),snapshot[table],table);
 assert.deepEqual((await scalar("SELECT dashboard_get_calculated_payroll('2020-01-01')")).calculation,payroll.calculation);
 assert.equal(await scalar('SELECT route_name FROM routes WHERE id=1'),'Synthetic route 1');
 assert.equal(await scalar("SELECT count(*)::int FROM route_change_history WHERE route_id=1 AND new_record->>'deleted_by'=$1",[id(1)]),1);
 ok('used route deletion preserves future trips, templates, closed attendance, prices, reporting mappings and payroll');
 await actor(2);
 await pg.exec("UPDATE runs SET dispatcher_notes='retained assignment edit' WHERE id=10");
 await scalar("SELECT dashboard_edit_run_direct(10,1,1,'retained route edit',2,0,false)");
 await scalar("SELECT dashboard_save_actual_observation(10,1,1,'retained observation',0)");
 await pg.exec("UPDATE runs SET status='completed' WHERE id=10");
 assert.equal(await scalar('SELECT route_id FROM trip_executions WHERE run_id=10'),1);
 await scalar("SELECT dashboard_close_attendance_through('2098-01-02','synthetic close after deletion')");
 await scalar("SELECT dashboard_reopen_attendance_date('2020-01-01','synthetic reopen')");
 await scalar("SELECT dashboard_close_attendance_through('2020-01-01','synthetic reclose')");
 ok('retained assignments remain editable; close/reopen/reclose continue after route deletion');
 await assert.rejects(()=>pg.query("INSERT INTO runs(service_date,route_id,driver_id,vehicle_id) VALUES('2099-01-01',1,$1,1)",[id(3)]),/已刪除/);
 await assert.rejects(()=>pg.query("INSERT INTO attendance_records(service_date,driver_id,entry_type,route_id) VALUES('2099-01-01',$1,'other',1)",[id(3)]),/已刪除/);
 await assert.rejects(()=>scalar('SELECT dashboard_save_day_template($1,$2,0)',[id(4),[{category:'日配',slot_index:1,route_id:1,vehicle_id:1}]]),/未啟用|已刪除/);
 await assert.rejects(()=>scalar("SELECT dashboard_apply_day_template($1,1,ARRAY['2099-02-01'::date],'{\"2099-02-01\":0}'::jsonb,false,$2)",[id(3),id(100)]),/未啟用|已刪除/);
 await scalar('SELECT dashboard_save_day_template($1,$2,1)',[id(3),[{category:'日配',slot_index:1,route_id:6,vehicle_id:1}]]);
 assert.equal((await scalar('SELECT rows FROM driver_day_templates WHERE driver_id=$1',[id(3)]))[0].route_id,6);
 ok('cached clients and old templates cannot create new trips; replacing template route remains possible');
 await scalar("SELECT route_catalog_rename_zone('常溫','常溫新名稱')");
 assert.equal(await scalar('SELECT temperature_zone FROM routes WHERE id=1'),'常溫新名稱');
 assert.equal(await scalar('SELECT temperature_zone_snapshot FROM runs WHERE id=10'),'常溫');
 assert.equal(await scalar('SELECT active FROM routes WHERE id=1'),false);
 ok('shared zone renaming still works without reviving routes or rewriting trip snapshots');
 await pg.exec('RESET ROLE');
 assert.equal(await scalar("SELECT count(*)::int FROM pg_constraint c WHERE c.contype='f' AND c.confrelid='public.routes'::regclass AND c.conrelid NOT IN ('public.payroll_rules'::regclass,'public.report_route_mappings'::regclass,'public.route_change_history'::regclass) AND NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.conrelid AND t.tgname='aab_route1473_reference')"),0);
 ok('every operational route foreign key is guarded; reporting and audit references remain readable');
 console.log('RESULT: '+checks+' route deletion database checks passed');
}catch(e){console.error('FAIL:',e.message,e.where||'');process.exitCode=1;}finally{await pg.close();}
