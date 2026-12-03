// pg-safeupdate and competing legacy/current calls in a disposable CI database.
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const container=process.env.POSTGRES_CONTAINER;
if(!container)throw Error('POSTGRES_CONTAINER must identify the disposable CI database');
const args=['exec','-i',container,'psql','-X','-qAt','-U','postgres','-v','ON_ERROR_STOP=1'];
const sql=(s,db='template1478')=>execFileSync('docker',[...args,'-d',db],{input:s,encoding:'utf8',maxBuffer:15e6});
sql('CREATE DATABASE template1478;','postgres');
sql(setup().replace('CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;',''));
for(const n of ['1471','1473','1475','1476','1477'])sql(migration(n));
const actor=`SELECT set_config('request.jwt.claim.sub','${id(1)}',false);SET ROLE authenticated;`;
const rows=JSON.stringify([{category:'日配',slot_index:1,route_id:1,vehicle_id:1}]);
sql(`${actor}INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'REMOVE-TEST');INSERT INTO routes(id,route_name,temperature_zone) VALUES(1,'TEST','常溫');SELECT dashboard_save_day_template('${id(3)}','${rows}',0);SELECT dashboard_save_shared_day_template('${id(100)}','測試共用','${rows}',0);SELECT dashboard_apply_shared_day_template('${id(100)}','${id(3)}',1,ARRAY['2098-01-01'::date],'{"2098-01-01":0}',false,'${id(101)}');`);
function session(script){
 let readyResolve;const ready=new Promise(r=>readyResolve=r),child=spawn('docker',[...args,'-d','template1478']);let out='',err='';
 child.stdout.on('data',d=>{out+=d;if(out.includes('LOCK_HELD'))readyResolve();});child.stderr.on('data',d=>err+=d);
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>{readyResolve();resolve({code,out,err});});});child.stdin.end(script);return {ready,done};
}
let first=session(`LOAD 'safeupdate';${actor}BEGIN;SELECT dashboard_save_shared_day_template('${id(100)}','已更新','${rows}',1);SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;let second=session("LOAD 'safeupdate';"+migration('1478'));
let a=await first.done,b=await second.done;assert.equal(a.code,0,a.err);assert.equal(b.code,0,b.err);
assert.equal(sql('SELECT count(*) FROM driver_day_templates WHERE driver_id IS NULL;').trim(),'0');
assert.equal(sql("SELECT count(*) FROM attendance_template_batches WHERE request_payload ? 'template_id';").trim(),'0');
assert.equal(sql("SELECT count(*) FROM runs WHERE status='assigned';").trim(),'1');
assert.equal(sql('SELECT count(*) FROM driver_day_templates WHERE driver_id IS NOT NULL;').trim(),'1');
console.log('PASS: guarded retirement waits for an in-flight shared save, deletes shared-only data and preserves the scheduled trip');
const apply=`SELECT dashboard_apply_day_template('${id(3)}',1,ARRAY['2098-01-02'::date],'{"2098-01-02":0}',false,'${id(102)}');`;
first=session(`LOAD 'safeupdate';${actor}BEGIN;${apply}SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);await first.ready;
second=session(`LOAD 'safeupdate';${actor}${apply}`);a=await first.done;b=await second.done;assert.equal(a.code,0,a.err);assert.equal(b.code,0,b.err);
assert.equal(sql("SELECT count(*) FROM runs WHERE service_date='2098-01-02';").trim(),'1');
sql(`LOAD 'safeupdate';${actor}SELECT dashboard_save_day_template('${id(3)}','[]',1);`);
assert.equal(sql(`SELECT jsonb_array_length(rows) FROM driver_day_templates WHERE driver_id='${id(3)}';`).trim(),'0');
console.log('PASS: personal application remains idempotent under concurrent retry and empty personal saves still work');
