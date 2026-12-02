// Disposable PGlite only. No company identities or records.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const pg=new PGlite();let checks=0;
const q=async(s,a)=>Object.values((await pg.query(s,a)).rows[0])[0];
const actor=n=>pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(n)}',false);SET ROLE authenticated;`);
const layout=d=>q('SELECT dashboard_get_attendance_layout($1)',[d]);
const settings=()=>q("SELECT dashboard_get_attendance_board_settings('2098-01-01')");
const save=(ids,revision)=>q('SELECT dashboard_save_attendance_driver_order($1,$2)',[ids,revision]);
const ok=s=>{checks++;console.log('PASS:',s);};
try{
 await pg.exec(setup());for(const n of ['1471','1473','1475'])await pg.exec(migration(n));await actor(1);
 await pg.exec("INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'ORDER-TEST');INSERT INTO routes(id,route_name,temperature_zone) VALUES(1,'排序測試','常溫');");
 await q("SELECT dashboard_save_day_plan('2020-01-01',$1,'日配',1,1,1,false,'歷史測試',null,null,0)",[id(3)]);
 await q("SELECT dashboard_save_day_plan('2098-01-01',$1,'日配',1,1,1,false,'未來測試',null,null,0)",[id(4)]);
 await q("SELECT dashboard_close_attendance_through('2020-01-01','synthetic')");
 const snapshot={};for(const table of ['profiles','runs','attendance_closeout_events'])snapshot[table]=await q(`SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM ${table} t`);
 const before=await layout('2020-01-01'),payroll=await q("SELECT dashboard_get_calculated_payroll('2020-01-01')");
 await pg.exec('RESET ROLE');await pg.exec(migration('1476'));await actor(1);
 for(const table of Object.keys(snapshot))assert.deepEqual(await q(`SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM ${table} t`),snapshot[table]);
 assert.deepEqual((await layout('2020-01-01')).groups,before.groups);
 let s=await settings();assert.deepEqual(s.driver_order_settings.drivers.map(d=>d.id),[id(3),id(4)]);assert.equal(s.driver_order_settings.revision,1);
 ok('migration preserves profiles, assignments, close snapshots and existing default ID order');
 await save([id(4),id(3)],1);
 assert.deepEqual((await layout('2098-01-01')).driver_order,[id(4),id(3)]);assert.deepEqual((await layout('2099-01-01')).driver_order,[id(4),id(3)]);
 assert.deepEqual((await layout('2020-01-01')).driver_order,[id(3),id(4)]);assert.deepEqual((await layout('2019-12-31')).driver_order,[id(3),id(4)]);
 for(const table of Object.keys(snapshot))assert.deepEqual(await q(`SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM ${table} t`),snapshot[table]);
 assert.deepEqual((await q("SELECT dashboard_get_calculated_payroll('2020-01-01')")).calculation,payroll.calculation);
 ok('shared order applies to open/future dates; explicitly and cumulatively closed dates keep prior order; payroll stays unchanged');
 await q("SELECT dashboard_reopen_attendance_date('2020-01-01','synthetic reopen')");assert.deepEqual((await layout('2020-01-01')).driver_order,[id(4),id(3)]);
 await q("SELECT dashboard_close_attendance_through('2020-01-01','synthetic reclose')");await save([id(3),id(4)],2);
 assert.deepEqual((await layout('2020-01-01')).driver_order,[id(4),id(3)]);assert.deepEqual((await layout('2019-12-31')).driver_order,[id(3),id(4)]);
 assert.deepEqual((await layout('2098-01-01')).driver_order,[id(3),id(4)]);
 ok('reopening uses current order and reclosing freezes it without changing earlier implicit dates');
 for(const ids of [[id(3),id(4)],null,[id(3)],[id(3),id(3)],[id(3),null],[id(3),id(2)],[id(3),id(4),id(99)]]){
  await assert.rejects(()=>save(ids,ids?.length===2&&ids[0]===id(3)&&ids[1]===id(4)?1:3),/已變更|重複|留空/);
 }
 assert.equal((await settings()).driver_order_settings.revision,3);
 ok('stale revision, omissions, duplicates, null, unknown and non-driver identities are rejected atomically');
 await pg.exec(`RESET ROLE;INSERT INTO auth.users(id) VALUES('${id(5)}');INSERT INTO profiles(id,display_name,role,active) VALUES('${id(5)}','新增測試司機','driver',true);UPDATE profiles SET active=false WHERE id='${id(4)}';`);await actor(1);
 s=await settings();assert.deepEqual(s.driver_order_settings.drivers.map(d=>d.id),[id(3),id(4),id(5)]);assert.equal(s.driver_order_settings.drivers[1].active,false);
 await assert.rejects(()=>save([id(3),id(4)],3),/名單已變更/);await save([id(5),id(4),id(3)],3);
 assert.deepEqual((await layout('2098-01-01')).driver_order,[id(5),id(4),id(3)]);
 ok('new drivers append; inactive identities retain position; roster changes cannot silently omit a driver');
 await actor(2);assert.deepEqual((await layout('2098-01-01')).driver_order,[id(5),id(4),id(3)]);
 await assert.rejects(()=>settings(),/Brian/);await assert.rejects(()=>save([id(3),id(4),id(5)],4),/Brian/);
 await assert.rejects(()=>q('SELECT private.attendance_driver_order_save($1,4)',[[id(3),id(4),id(5)]]),/Brian/);
 for(const sql of ['SELECT * FROM private.attendance_driver_order_versions','SELECT private.attendance_driver_order_current()','SELECT private.attendance_driver_order_settings()',"INSERT INTO private.attendance_driver_order_versions(revision,driver_ids) VALUES(100,'{}')"])await assert.rejects(()=>pg.exec(sql),/permission/);
 await actor(3);assert.deepEqual((await layout('2098-01-01')).driver_order,[]);await assert.rejects(()=>save([id(3),id(4),id(5)],4),/Brian/);
 await actor(4);await assert.rejects(()=>layout('2098-01-01'),/登入/);
 await pg.exec("RESET ROLE;SELECT set_config('request.jwt.claim.sub','',false);SET ROLE anon;");await assert.rejects(()=>save([],4),/permission/);
 ok('only Brian can save; supervisors read shared order; drivers receive no roster IDs; anonymous/inactive/direct bypasses denied');
 await pg.exec('RESET ROLE');assert.equal(await q('SELECT count(*)::int FROM private.attendance_driver_order_versions'),4);
 assert.equal(await q('SELECT changed_by FROM private.attendance_driver_order_versions WHERE revision=4'),id(1));
 assert.equal(await q("SELECT prosecdef FROM pg_proc WHERE oid='public.dashboard_save_attendance_driver_order(uuid[],integer)'::regprocedure"),false);
 ok('configuration revisions are retained with actor; public RPC stays security invoker');
 console.log('RESULT: '+checks+' driver-order database checks passed');
}catch(e){console.error(e);process.exitCode=1;}finally{await pg.close();}
