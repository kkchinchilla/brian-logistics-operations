// Competing billing edits in a disposable PostgreSQL database with safeupdate enabled.
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const container=process.env.POSTGRES_CONTAINER;if(!container)throw Error('POSTGRES_CONTAINER must identify disposable CI PostgreSQL');
const args=['exec','-i',container,'psql','-X','-qAt','-U','postgres','-v','ON_ERROR_STOP=1'];
const sql=(s,db='billing1479')=>execFileSync('docker',[...args,'-d',db],{input:s,encoding:'utf8',maxBuffer:15e6});
sql('CREATE DATABASE billing1479;','postgres');sql(setup().replace('CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;',''));
for(const n of ['1471','1473','1475','1476','1477','1478'])sql(migration(n));sql("LOAD 'safeupdate';"+migration('1479'));
function session(script){
 let readyResolve;const ready=new Promise(r=>readyResolve=r),child=spawn('docker',[...args,'-d','billing1479']);let out='',err='';
 child.stdout.on('data',d=>{out+=d;if(out.includes('LOCK_HELD'))readyResolve();});child.stderr.on('data',d=>err+=d);
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>{readyResolve();resolve({code,out,err});});});child.stdin.end(script);return {ready,done};
}
const save=(name,enabled)=>`SELECT dashboard_account_save('${id(1)}','${id(2)}','edit','${name}','dispatcher',${enabled},'2098-01-15',0);`;
const first=session(`LOAD 'safeupdate';SET ROLE service_role;BEGIN;${save('Accepted',false)}SELECT 'LOCK_HELD';SELECT pg_sleep(1.5);COMMIT;`);await first.ready;
const second=session(`LOAD 'safeupdate';SET ROLE service_role;${save('Stale',true)}`);
const a=await first.done,b=await second.done;assert.equal(a.code,0,a.err);assert.notEqual(b.code,0);assert.match(b.err,/計費設定已變更/);
assert.equal(sql(`SELECT count(*) FROM private.account_payroll_versions WHERE account_id='${id(2)}';`).trim(),'1');assert.equal(sql(`SELECT display_name FROM profiles WHERE id='${id(2)}';`).trim(),'Accepted');
assert.equal(sql(`SELECT count(*) FROM private.account_admin_audit WHERE target_id='${id(2)}' AND action='edit';`).trim(),'1');
console.log('PASS: competing settings serialize; stale edit rolls back profile, billing version and audit atomically under safeupdate');
const actor=`SELECT set_config('request.jwt.claim.sub','${id(1)}',false);SET ROLE authenticated;`;
sql(`${actor}INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'ROLE-TEST');INSERT INTO routes(id,route_name,temperature_zone) VALUES(1,'TEST','常溫');SELECT dashboard_save_day_plan('2098-01-15','${id(2)}','日配',1,1,1,false,'synthetic',null,null,0);SELECT dashboard_close_attendance_through('2098-01-15','synthetic');`);
const b0=JSON.parse(sql(`${actor}SELECT dashboard_get_calculated_payroll('2098-01-01');`).trim().split('\n').at(-1));assert.equal(b0.calculation.summaries.find(s=>s.driverId===id(2)).salary,0);assert.equal(b0.finalized.deliveries.length,1);
console.log('PASS: native PostgreSQL retains supervisor closeout records while unpaid runs do not require a rate or enter payroll');
