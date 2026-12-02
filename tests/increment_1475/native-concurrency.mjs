// Real concurrent PostgreSQL sessions in Actions' disposable container only.
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const container=process.env.POSTGRES_CONTAINER;
if(!container)throw Error('POSTGRES_CONTAINER must identify the disposable CI database');
const args=['exec','-i',container,'psql','-X','-qAt','-U','postgres','-v','ON_ERROR_STOP=1'];
const sql=(s,db='template1475')=>execFileSync('docker',[...args,'-d',db],{input:s,encoding:'utf8',maxBuffer:15e6});
sql('CREATE DATABASE template1475;','postgres');
sql(setup().replace('CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;',''));
sql(migration('1471'));sql(migration('1473'));sql(migration('1475'));
const actor=`SELECT set_config('request.jwt.claim.sub','${id(1)}',false);SET ROLE authenticated;`;
sql(`${actor}INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'REUSE-TEST'),(2,'TEMPLATE-TEST');INSERT INTO routes(id,route_name,temperature_zone) VALUES(1,'TEST','常溫');`);
function session(script){
 let readyResolve;const ready=new Promise(r=>readyResolve=r),child=spawn('docker',[...args,'-d','template1475']);let out='',err='';
 child.stdout.on('data',d=>{out+=d;if(out.includes('LOCK_HELD'))readyResolve();});child.stderr.on('data',d=>err+=d);
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>{readyResolve();resolve({code,out,err});});});child.stdin.end(script);return {ready,done};
}

let first=session(`LOAD 'safeupdate';${actor}BEGIN;SELECT dashboard_delete_vehicle(1,0);SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;
let second=session(`LOAD 'safeupdate';${actor}INSERT INTO vehicles(id,plate_number) VALUES(3,'REUSE-TEST');`);
let a=await first.done,b=await second.done;assert.equal(a.code,0,a.err);assert.equal(b.code,0,b.err);
assert.equal(sql("SELECT count(*) FROM vehicles WHERE plate_number='REUSE-TEST' AND deleted_at IS NULL;").trim(),'1');
assert.equal(sql("SELECT count(*) FROM vehicles WHERE plate_number='REUSE-TEST' AND deleted_at IS NOT NULL;").trim(),'1');
console.log('PASS: a concurrent new vehicle waits for deletion and reuses the plate under pg-safeupdate');
first=session(`LOAD 'safeupdate';${actor}BEGIN;INSERT INTO vehicles(id,plate_number) VALUES(4,'RACE-TEST');SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;second=session(`LOAD 'safeupdate';${actor}INSERT INTO vehicles(id,plate_number) VALUES(5,'RACE-TEST');`);
a=await first.done;b=await second.done;assert.equal(a.code,0,a.err);assert.notEqual(b.code,0);assert.match(b.err,/unique/);
console.log('PASS: concurrent new vehicles cannot share an undeleted plate');
const rows=JSON.stringify([{category:'日配',slot_index:1,route_id:1,vehicle_id:2}]);
const save=revision=>`SELECT dashboard_save_shared_day_template('${id(100)}','Synthetic','${rows}',${revision});`;
sql(`LOAD 'safeupdate';${actor}${save(0)}`);
first=session(`LOAD 'safeupdate';${actor}BEGIN;${save(1)}SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;second=session(`LOAD 'safeupdate';${actor}${save(1)}`);
a=await first.done;b=await second.done;assert.equal(a.code,0,a.err);assert.notEqual(b.code,0);assert.match(b.err,/已被其他人更新/);
console.log('PASS: concurrent shared-template saves reject a stale revision under pg-safeupdate');
const apply=`SELECT dashboard_apply_shared_day_template('${id(100)}','${id(3)}',2,ARRAY['2099-01-01'::date],'{"2099-01-01":0}',false,'${id(200)}');`;
first=session(`LOAD 'safeupdate';${actor}BEGIN;${apply}SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;second=session(`LOAD 'safeupdate';${actor}${apply}`);
a=await first.done;b=await second.done;assert.equal(a.code,0,a.err);assert.equal(b.code,0,b.err);
assert.equal(sql("SELECT count(*) FROM runs WHERE service_date='2099-01-01';").trim(),'1');
console.log('PASS: concurrent retries of shared-template apply produce one set of runs');
