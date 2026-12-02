// Disposable database only; no company data or accounts.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const pg=new PGlite();let checks=0;
const q=async(s,a)=>Object.values((await pg.query(s,a)).rows[0])[0];
const actor=n=>pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(n)}',false);SET ROLE authenticated;`);
const rows=[{category:'日配',slot_index:1,route_id:1,vehicle_id:1}];
const save=(rs,rev,driver=3)=>q('SELECT dashboard_save_day_template($1,$2,$3)',[id(driver),rs,rev]);
const apply=(rev,req,overwrite=true)=>q("SELECT dashboard_apply_day_template($1,$2,ARRAY['2098-01-01'::date],$3,$4,$5)",[id(3),rev,{'2098-01-01':1},overwrite,id(req)]);
const snapshot=()=>q(`SELECT jsonb_build_object(
 'runs',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM runs t),
 'days',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY service_date,driver_id),'[]') FROM attendance_driver_days t),
 'closeouts',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY service_date),'[]') FROM daily_attendance_closeouts t),
 'executions',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM trip_executions t),
 'batches',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY request_id),'[]') FROM attendance_template_batches t))`);
const ok=s=>{checks++;console.log('PASS:',s);};
try{
 await pg.exec(setup());for(const n of ['1471','1473','1475','1476'])await pg.exec(migration(n));await actor(1);
 await pg.exec("INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'EMPTY-TEST');INSERT INTO routes(id,route_name,temperature_zone) VALUES(1,'清空範本測試路線','常溫');");
 const original=await save(rows,0);
 await q("SELECT dashboard_apply_day_template($1,1,ARRAY['2020-01-01'::date,'2098-01-01'::date],$2,false,$3)",[id(3),{'2020-01-01':0,'2098-01-01':0},id(100)]);
 await q("SELECT dashboard_close_attendance_through('2020-01-01','synthetic')");
 await q("SELECT dashboard_set_driver_leave('2098-01-02',$1,true,0)",[id(3)]);
 const shared=await q('SELECT dashboard_save_shared_day_template($1,$2,$3,0)',[id(200),'保留共用範本',rows]);
 const before=await snapshot();
 await assert.rejects(()=>save([],1),/1 至 150/);
 ok('reproduces the original empty-save failure before migration');
 await pg.exec('RESET ROLE');await pg.exec(migration('1477'));await actor(1);
 assert.deepEqual(await q('SELECT to_jsonb(t) FROM driver_day_templates t WHERE driver_id=$1',[id(3)]),original);
 assert.deepEqual(await snapshot(),before);
 const empty=await save([],1);assert.deepEqual(empty.rows,[]);assert.equal(empty.id,original.id);assert.equal(empty.driver_id,id(3));assert.equal(empty.revision,2);assert.equal(empty.updated_by,id(1));
 assert.deepEqual(await q('SELECT rows FROM driver_day_templates WHERE driver_id=$1',[id(3)]),[]);
 assert.deepEqual(await snapshot(),before);
 assert.deepEqual(await q('SELECT to_jsonb(t) FROM driver_day_templates t WHERE id=$1',[id(200)]),shared);
 ok('clearing persists [] with the same driver/template ID and a new revision; schedules, leave, closeouts, executions and shared template are unchanged');
 await assert.rejects(()=>apply(2,101),/1 至 150/);await assert.rejects(()=>apply(1,102),/範本已被更新/);
 assert.deepEqual(await snapshot(),before);
 ok('empty and stale templates cannot apply, including overwrite mode; no runs or day metadata are changed');
 await assert.rejects(()=>save(rows,1),/已被其他人更新/);
 const filled=await save(rows,2);assert.equal(filled.revision,3);assert.equal(filled.id,original.id);assert.deepEqual(filled.rows,rows);
 await assert.rejects(()=>save([],2),/已被其他人更新/);
 await actor(2);const cleared=await save([],3);assert.equal(cleared.revision,4);assert.equal(cleared.updated_by,id(2));
 const newEmpty=await save([],0,4);assert.deepEqual(newEmpty.rows,[]);assert.equal(newEmpty.revision,1);assert.equal(newEmpty.driver_id,id(4));
 ok('empty templates can be refilled; stale clear/refill is rejected; existing supervisor permissions and first empty save work');
 for(const invalid of [null,{},'bad',[{}],Array(151).fill(rows[0]),[rows[0],rows[0]],[{...rows[0],route_id:999}]])await assert.rejects(()=>save(invalid,4));
 await assert.rejects(()=>save([],null),/已被其他人更新/);
 await assert.rejects(()=>save([],0,999),/司機/);
 await assert.rejects(()=>save([],0,1),/司機/);
 await assert.rejects(()=>q('SELECT dashboard_save_day_template(NULL,$1,0)',[[]]),/司機/);
 await assert.rejects(()=>q('SELECT dashboard_save_shared_day_template($1,$2,$3,1)',[id(200),'保留共用範本',[]]),/1 至 150/);
 assert.deepEqual(await q('SELECT to_jsonb(t) FROM driver_day_templates t WHERE driver_id=$1',[id(3)]),cleared);
 ok('invalid payloads/driver/revision and empty shared templates remain rejected without changing the saved template');
 await assert.rejects(()=>pg.exec(`UPDATE driver_day_templates SET rows='[]' WHERE driver_id='${id(3)}'`),/permission/);
 await actor(3);await assert.rejects(()=>save([],4),/主管|權限/);
 await assert.rejects(()=>q('SELECT private.template1477_save_driver($1,$2,4)',[id(3),[]]),/主管|權限/);
 await pg.exec(`RESET ROLE;UPDATE profiles SET active=false WHERE id='${id(2)}';`);await actor(2);await assert.rejects(()=>save([],4),/主管|權限/);
 await pg.exec("RESET ROLE;SELECT set_config('request.jwt.claim.sub','',false);SET ROLE anon;");await assert.rejects(()=>save([],4),/permission/);
 await pg.exec('RESET ROLE');assert.equal(await q("SELECT prosecdef FROM pg_proc WHERE oid='public.dashboard_save_day_template(uuid,jsonb,integer)'::regprocedure"),false);
 await assert.rejects(()=>pg.exec(`UPDATE driver_day_templates SET rows='[]' WHERE id='${id(200)}'`),/check constraint/);
 assert.deepEqual(await snapshot(),before);
 ok('driver/inactive/anonymous/direct writes remain denied; public wrapper is invoker and table constraint still rejects empty shared rows');
 console.log('RESULT: '+checks+' empty-template database acceptance checks passed');
}catch(e){console.error(e);process.exitCode=1;}finally{await pg.close();}
