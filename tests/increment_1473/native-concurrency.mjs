// Real concurrent PostgreSQL sessions in Actions' disposable container only.
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const container=process.env.POSTGRES_CONTAINER;
if(!container)throw Error('POSTGRES_CONTAINER must identify the disposable CI database');
const args=['exec','-i',container,'psql','-X','-qAt','-U','postgres','-v','ON_ERROR_STOP=1'];
const sql=(s,db='route1473')=>execFileSync('docker',[...args,'-d',db],{input:s,encoding:'utf8',maxBuffer:15e6});
sql('CREATE DATABASE route1473;','postgres');
sql(setup().replace('CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;',''));
sql(migration('1471'));sql(migration('1473'));
const actor=`SELECT set_config('request.jwt.claim.sub','${id(1)}',false);SET ROLE authenticated;`;
sql(`${actor}INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'TEST-ONLY');INSERT INTO routes(id,route_name,temperature_zone) SELECT n,'RACE-'||n,'常溫' FROM generate_series(101,104) n;`);
assert.match(sql(`LOAD 'safeupdate';${actor}SELECT dashboard_delete_route(103,0);`),/"deleted": true/);
console.log('PASS: route deletion succeeds under native pg-safeupdate');
function session(script){
 let readyResolve;const ready=new Promise(r=>readyResolve=r),child=spawn('docker',[...args,'-d','route1473']);let out='',err='';
 child.stdout.on('data',d=>{out+=d;if(out.includes('LOCK_HELD'))readyResolve();});child.stderr.on('data',d=>err+=d);
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>{readyResolve();resolve({code,out,err});});});child.stdin.end(script);return {ready,done};
}
const trip=(r,date)=>`INSERT INTO runs(service_date,route_id,driver_id,vehicle_id) VALUES('${date}',${r},'${id(3)}',1);`;
let first=session(`LOAD 'safeupdate';${actor}BEGIN;${trip(101,'2099-01-01')}SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;
let second=session(`LOAD 'safeupdate';${actor}SELECT dashboard_delete_route(101,0);`);
let a=await first.done,b=await second.done;assert.equal(a.code,0,a.err);assert.equal(b.code,0,b.err);
assert.equal(sql('SELECT count(*) FROM runs r JOIN routes t ON t.id=r.route_id WHERE t.id=101 AND t.deleted_at IS NOT NULL;').trim(),'1');
console.log('PASS: a trip committed first is retained when its route is subsequently deleted');
first=session(`LOAD 'safeupdate';${actor}BEGIN;SELECT dashboard_delete_route(102,0);SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;second=session(`LOAD 'safeupdate';${actor}${trip(102,'2099-01-02')}`);
a=await first.done;b=await second.done;assert.equal(a.code,0,a.err);assert.notEqual(b.code,0);assert.match(b.err,/已刪除/);
assert.equal(sql('SELECT count(*) FROM runs WHERE route_id=102;').trim(),'0');
console.log('PASS: a deletion committed first prevents the concurrent new assignment');
first=session(`LOAD 'safeupdate';${actor}BEGIN;UPDATE routes SET route_name='Edited identity' WHERE id=104;SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);
await first.ready;second=session(`LOAD 'safeupdate';${actor}SELECT dashboard_delete_route(104,0);`);
a=await first.done;b=await second.done;assert.equal(a.code,0,a.err);assert.notEqual(b.code,0);assert.match(b.err,/已變更/);
assert.equal(sql('SELECT deleted_at IS NULL FROM routes WHERE id=104;').trim(),'t');
console.log('PASS: a concurrent catalog edit invalidates the deletion confirmation');
