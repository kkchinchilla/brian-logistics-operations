// Execute only in the disposable Actions PostgreSQL container, never Supabase.
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {setup,migration,id} from './setup.mjs';
const container=process.env.POSTGRES_CONTAINER;
if(!container)throw Error('POSTGRES_CONTAINER must identify the disposable CI database');
const args=['exec','-i',container,'psql','-X','-qAt','-U','postgres','-v','ON_ERROR_STOP=1'];
const sql=(s,db='vehicle1471')=>execFileSync('docker',[...args,'-d',db],{input:s,encoding:'utf8',maxBuffer:15e6});
sql('CREATE DATABASE vehicle1471;','postgres');
sql(setup().replace('CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;',''));
sql(migration('1471'));
const actor=`SELECT set_config('request.jwt.claim.sub','${id(1)}',false);SET ROLE authenticated;`;
sql(`INSERT INTO vehicles(id,plate_number) VALUES(101,'RACE-101'),(102,'RACE-102'),(103,'SAFE-103');`);
assert.match(sql(`LOAD 'safeupdate';${actor}SELECT dashboard_delete_vehicle(103,0);`),/"deleted": true/);
console.log('PASS: deletion succeeds with native pg-safeupdate enabled');
function session(script){
 let readyResolve;const ready=new Promise(r=>readyResolve=r);
 const child=spawn('docker',[...args,'-d','vehicle1471']);let out='',err='';
 child.stdout.on('data',d=>{out+=d;if(out.includes('LOCK_HELD'))readyResolve();});child.stderr.on('data',d=>err+=d);
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>{readyResolve();resolve({code,out,err});});});
 child.stdin.end(script);return {ready,done};
}
// Both writers share the transaction lock. The loser must see committed state.
let first=session(`LOAD 'safeupdate';${actor}BEGIN;INSERT INTO vehicle_owner_bindings(driver_id,vehicle_id,effective_from) VALUES('${id(3)}',101,'2099-01-01');SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;
let second=session(`LOAD 'safeupdate';${actor}SELECT dashboard_delete_vehicle(101,0);`);
let a=await first.done,b=await second.done;assert.equal(a.code,0,a.err);assert.notEqual(b.code,0);assert.match(b.err,/使用關聯/);
assert.equal(sql('SELECT deleted_at IS NULL FROM vehicles WHERE id=101;').trim(),'t');
console.log('PASS: concurrent binding committed before deletion prevents deletion');
first=session(`LOAD 'safeupdate';${actor}BEGIN;SELECT dashboard_delete_vehicle(102,0);SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;
second=session(`LOAD 'safeupdate';${actor}INSERT INTO vehicle_owner_bindings(driver_id,vehicle_id,effective_from) VALUES('${id(3)}',102,'2099-01-01');`);
a=await first.done;b=await second.done;assert.equal(a.code,0,a.err);assert.notEqual(b.code,0);assert.match(b.err,/已刪除|停用/);
assert.equal(sql('SELECT count(*) FROM vehicle_owner_bindings WHERE vehicle_id=102;').trim(),'0');
console.log('PASS: concurrent deletion committed first prevents a new binding');
