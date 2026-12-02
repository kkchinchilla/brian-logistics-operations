// PostgreSQL and pg-safeupdate in the disposable Actions database only.
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const container=process.env.POSTGRES_CONTAINER;
if(!container)throw Error('POSTGRES_CONTAINER must identify the disposable CI database');
const args=['exec','-i',container,'psql','-X','-qAt','-U','postgres','-v','ON_ERROR_STOP=1'];
const sql=(s,db='template1477')=>execFileSync('docker',[...args,'-d',db],{input:s,encoding:'utf8',maxBuffer:15e6});
sql('CREATE DATABASE template1477;','postgres');
sql(setup().replace('CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;',''));
for(const n of ['1471','1473','1475','1476'])sql(migration(n));
const actor=`SELECT set_config('request.jwt.claim.sub','${id(1)}',false);SET ROLE authenticated;`;
const rows=JSON.stringify([{category:'日配',slot_index:1,route_id:1,vehicle_id:1}]);
const save=(value,rev)=>`SELECT dashboard_save_day_template('${id(3)}','${value}',${rev});`;
sql(`${actor}INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'EMPTY-TEST');INSERT INTO routes(id,route_name,temperature_zone) VALUES(1,'TEST','常溫');${save(rows,0)}INSERT INTO runs(service_date,route_id,vehicle_id,driver_id,attendance_category,attendance_slot_index) VALUES('2098-01-01',1,1,'${id(3)}','日配',1);`);
sql("LOAD 'safeupdate';"+migration('1477'));
function session(script){
 let readyResolve;const ready=new Promise(r=>readyResolve=r),child=spawn('docker',[...args,'-d','template1477']);let out='',err='';
 child.stdout.on('data',d=>{out+=d;if(out.includes('LOCK_HELD'))readyResolve();});child.stderr.on('data',d=>err+=d);
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>{readyResolve();resolve({code,out,err});});});child.stdin.end(script);return {ready,done};
}
const first=session(`LOAD 'safeupdate';${actor}BEGIN;${save('[]',1)}SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;const second=session(`LOAD 'safeupdate';${actor}${save(rows,1)}`);
const a=await first.done,b=await second.done;assert.equal(a.code,0,a.err);assert.notEqual(b.code,0);assert.match(b.err,/已被其他人更新/);
assert.deepEqual(JSON.parse(sql(`SELECT rows FROM driver_day_templates WHERE driver_id='${id(3)}';`).trim()),[]);
const attempt=session(`LOAD 'safeupdate';${actor}SELECT dashboard_apply_day_template('${id(3)}',2,ARRAY['2098-01-01'::date],'{"2098-01-01":0}',true,'${id(99)}');`);
const result=await attempt.done;assert.notEqual(result.code,0);assert.match(result.err,/1 至 150/);
assert.equal(sql("SELECT count(*) FROM runs WHERE status='assigned';").trim(),'1');
sql(`LOAD 'safeupdate';${actor}${save(rows,2)}`);
console.log('PASS: guarded migration, concurrent clear/refill conflict, empty-apply denial and retained scheduled trip');
