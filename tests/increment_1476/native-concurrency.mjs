// Real concurrent PostgreSQL sessions in Actions' disposable container only.
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const container=process.env.POSTGRES_CONTAINER;
if(!container)throw Error('POSTGRES_CONTAINER must identify the disposable CI database');
const args=['exec','-i',container,'psql','-X','-qAt','-U','postgres','-v','ON_ERROR_STOP=1'];
const sql=(s,db='driver1476')=>execFileSync('docker',[...args,'-d',db],{input:s,encoding:'utf8',maxBuffer:15e6});
sql('CREATE DATABASE driver1476;','postgres');
sql(setup().replace('CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;',''));
sql(migration('1471'));sql(migration('1473'));sql(migration('1475'));
const actor=`SELECT set_config('request.jwt.claim.sub','${id(1)}',false);SET ROLE authenticated;`;
sql(`${actor}INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'ORDER-TEST');INSERT INTO routes(id,route_name,temperature_zone) VALUES(1,'TEST','常溫');INSERT INTO runs(service_date,route_id,vehicle_id,driver_id,attendance_category,attendance_slot_index) VALUES('2020-01-01',1,1,'${id(3)}','日配',1);SELECT dashboard_close_attendance_through('2020-01-01','synthetic');`);
sql("LOAD 'safeupdate';"+migration('1476'));
console.log('PASS: driver-order migration/backfill succeeds under pg-safeupdate');
function session(script){
 let readyResolve;const ready=new Promise(r=>readyResolve=r),child=spawn('docker',[...args,'-d','driver1476']);let out='',err='';
 child.stdout.on('data',d=>{out+=d;if(out.includes('LOCK_HELD'))readyResolve();});child.stderr.on('data',d=>err+=d);
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>{readyResolve();resolve({code,out,err});});});child.stdin.end(script);return {ready,done};
}

const save=(ids,rev)=>`SELECT dashboard_save_attendance_driver_order(ARRAY[${ids.map(n=>"'"+id(n)+"'::uuid").join(',')}],${rev});`;
let first=session(`LOAD 'safeupdate';${actor}BEGIN;${save([4,3],1)}SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;let second=session(`LOAD 'safeupdate';${actor}${save([3,4],1)}`);
let a=await first.done,b=await second.done;assert.equal(a.code,0,a.err);assert.notEqual(b.code,0);assert.match(b.err,/順序已變更/);
console.log('PASS: concurrent reorders reject a stale revision');
first=session(`LOAD 'safeupdate';${actor}BEGIN;SELECT dashboard_close_attendance_through('2021-01-01','synthetic close');SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;second=session(`LOAD 'safeupdate';${actor}${save([3,4],2)}`);
a=await first.done;b=await second.done;assert.equal(a.code,0,a.err);assert.equal(b.code,0,b.err);
const order=d=>JSON.parse(sql(`${actor}SELECT dashboard_get_attendance_layout('${d}')->'driver_order';`).trim().split('\n').at(-1));
assert.deepEqual(order('2021-01-01'),[id(4),id(3)]);assert.deepEqual(order('2099-01-01'),[id(3),id(4)]);
console.log('PASS: close-first race freezes the prior order while later open dates use the new order');
first=session(`LOAD 'safeupdate';${actor}BEGIN;${save([4,3],3)}SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;second=session(`LOAD 'safeupdate';${actor}SELECT dashboard_close_attendance_through('2022-01-01','synthetic close after save');`);
a=await first.done;b=await second.done;assert.equal(a.code,0,a.err);assert.equal(b.code,0,b.err);assert.deepEqual(order('2022-01-01'),[id(4),id(3)]);
assert.equal(sql('SELECT count(*) FROM runs;').trim(),'1');
console.log('PASS: save-first race freezes the updated order without rewriting assignments');
