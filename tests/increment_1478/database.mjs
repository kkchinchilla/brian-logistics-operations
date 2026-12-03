// Migration/removal acceptance on fictional data in a disposable database only.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const pg=new PGlite();let checks=0;
const q=async(s,a)=>Object.values((await pg.query(s,a)).rows[0])[0];
const actor=n=>pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(n)}',false);SET ROLE authenticated;`);
const rows=(r=1)=>[{category:'日配',slot_index:1,route_id:r,vehicle_id:r}];
const save=(driver,rs,rev)=>q('SELECT dashboard_save_day_template($1,$2,$3)',[id(driver),rs,rev]);
const apply=(driver,rev,date,request,expected=0,overwrite=false)=>q('SELECT dashboard_apply_day_template($1,$2,ARRAY[$3::date],$4,$5,$6)',[id(driver),rev,date,{[date]:expected},overwrite,id(request)]);
const sharedApply=(date,request)=>q('SELECT dashboard_apply_shared_day_template($1,$2,1,ARRAY[$3::date],$4,false,$5)',[id(101),id(3),date,{[date]:0},id(request)]);
const snapshot=()=>q(`SELECT jsonb_build_object(
 'runs',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM runs t),
 'days',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY service_date,driver_id),'[]') FROM attendance_driver_days t),
 'closeouts',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY service_date),'[]') FROM daily_attendance_closeouts t),
 'observations',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM daily_run_observations t),
 'executions',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM trip_executions t))`);
const personal=()=>q("SELECT jsonb_agg(to_jsonb(t) ORDER BY driver_id) FROM driver_day_templates t WHERE driver_id IS NOT NULL");
const receipts=()=>q("SELECT jsonb_agg(to_jsonb(t) ORDER BY request_id) FROM attendance_template_batches t WHERE NOT (request_payload ? 'template_id')");
const ok=s=>{checks++;console.log('PASS:',s);};
try{
 await pg.exec(setup());for(const n of ['1471','1473','1475','1476','1477'])await pg.exec(migration(n));await actor(1);
 await pg.exec("INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO vehicles(id,plate_number) VALUES(1,'SHARED-TEST'),(2,'PERSONAL-TEST'),(3,'UNUSED-TEST');INSERT INTO routes(id,route_name,temperature_zone) VALUES(1,'共用資料測試','常溫'),(2,'司機資料測試','常溫'),(3,'未套用測試','常溫');");
 await save(3,rows(2),0);await save(4,[],0);
 await q('SELECT dashboard_save_shared_day_template($1,$2,$3,0)',[id(101),'已套用共用範本',rows()]);
 await q('SELECT dashboard_save_shared_day_template($1,$2,$3,0)',[id(102),'未套用共用範本',rows(3)]);
 await sharedApply('2020-01-01',201);await sharedApply('2098-01-01',202);
 await q("SELECT dashboard_close_attendance_through('2020-01-01','synthetic')");
 const applied=await apply(3,1,'2098-01-02',203);
 await q("SELECT dashboard_set_driver_leave('2098-01-03',$1,true,0)",[id(3)]);
 const before=await snapshot(),templatesBefore=await personal(),receiptsBefore=await receipts();
 assert.equal((await q('SELECT dashboard_get_vehicle_deletion(3)')).counts.templates,1);
 await pg.exec('RESET ROLE');await pg.exec(migration('1478'));await actor(1);
 assert.equal(await q('SELECT count(*)::int FROM driver_day_templates WHERE driver_id IS NULL'),0);
 assert.equal(await q("SELECT count(*)::int FROM attendance_template_batches WHERE request_payload ? 'template_id'"),0);
 assert.deepEqual(await personal(),templatesBefore);assert.deepEqual(await receipts(),receiptsBefore);assert.deepEqual(await snapshot(),before);
 ok('only shared templates and shared application receipts are deleted; personal/empty templates and all dated records remain byte-for-byte unchanged');
 for(const fn of ['public.dashboard_save_shared_day_template(uuid,text,jsonb,integer)','public.dashboard_apply_shared_day_template(uuid,uuid,integer,date[],jsonb,boolean,uuid)','private.template1475_save(uuid,text,jsonb,integer)','private.template1475_apply(uuid,uuid,integer,date[],jsonb,boolean,uuid)'])assert.equal(await q('SELECT to_regprocedure($1)::text',[fn]),null);
 await assert.rejects(()=>q('SELECT dashboard_save_shared_day_template($1,$2,$3,0)',[id(101),'retired',rows()]),/does not exist/);
 await assert.rejects(()=>sharedApply('2098-01-01',202),/does not exist/);
 await pg.exec('RESET ROLE');await assert.rejects(()=>pg.exec("INSERT INTO driver_day_templates(driver_id,name,rows,revision) VALUES(NULL,'retired','[]',1)"),/not-null/);await actor(1);
 assert.deepEqual(await snapshot(),before);
 ok('shared public/private RPCs are removed, stale retries cannot run, and the table disallows driver-unbound records');
 assert.deepEqual(await apply(3,1,'2098-01-02',203),applied);assert.deepEqual(await snapshot(),before);
 const cleared=await save(3,[],1);assert.equal(cleared.revision,2);assert.deepEqual(cleared.rows,[]);assert.equal(cleared.id,templatesBefore.find(t=>t.driver_id===id(3)).id);
 await assert.rejects(()=>apply(3,2,'2098-01-01',204,1,true),/1 至 150/);
 await assert.rejects(()=>save(3,rows(2),1),/已被其他人更新/);
 assert.deepEqual(await snapshot(),before);await save(3,rows(2),2);
 assert.deepEqual((await apply(3,3,'2098-01-04',205)).applied_dates,['2098-01-04']);
 assert.deepEqual((await apply(3,3,'2020-01-01',206)).skipped.map(x=>x.reason),['已結案']);
 assert.deepEqual((await apply(3,3,'2098-01-03',207)).skipped.map(x=>x.reason),['休假']);
 ok('personal apply retries remain idempotent; empty save/refill, revision checks, date application, closed-day and leave guards still work');
 const snap=await snapshot();
 await assert.rejects(()=>q("SELECT dashboard_apply_day_template($1,3,ARRAY['2098-02-01'::date,'2098-02-02'::date],$2,false,$3)",[id(3),{'2098-02-01':0,'2098-02-02':999},id(208)]),/本批未寫入/);assert.deepEqual(await snapshot(),snap);
 await assert.rejects(()=>apply(3,2,'2098-02-01',209),/範本已被更新/);
 await assert.rejects(()=>apply(4,1,'2098-02-01',210),/1 至 150/);
 assert.equal((await q('SELECT dashboard_get_vehicle_deletion(3)')).counts.templates,0);
 const used=await q('SELECT dashboard_get_vehicle_deletion(1)');assert.equal(used.counts.templates,0);assert(used.blocked);
 const personalUse=await q('SELECT dashboard_get_vehicle_deletion(2)');assert.equal(personalUse.counts.templates,1);assert(personalUse.items.some(t=>t.kind==='templates'&&t.driver_id===id(3)));
 ok('stale batch rolls back atomically; shared-only template dependencies disappear while scheduled and driver-template dependencies remain');
 await actor(2);await save(4,rows(3),1);assert.deepEqual((await apply(4,2,'2099-01-01',211)).applied_dates,['2099-01-01']);
 await actor(3);await assert.rejects(()=>apply(3,3,'2099-01-02',212),/主管|權限/);await assert.rejects(()=>save(3,[],3),/主管|權限/);
 await assert.rejects(()=>q('SELECT private.template1478_apply_driver($1,3,ARRAY[\'2099-01-02\'::date],$2,false,$3)',[id(3),{'2099-01-02':0},id(213)]),/主管|權限/);
 await pg.exec("RESET ROLE;SELECT set_config('request.jwt.claim.sub','',false);SET ROLE anon;");await assert.rejects(()=>apply(3,3,'2099-01-02',214),/permission/);
 await pg.exec('RESET ROLE');assert.equal(await q("SELECT prosecdef FROM pg_proc WHERE oid='public.dashboard_apply_day_template(uuid,integer,date[],jsonb,boolean,uuid)'::regprocedure"),false);
 ok('existing supervisor access is retained; driver/anonymous calls and direct private invocation remain protected');
 console.log('RESULT: '+checks+' shared-template removal database checks passed');
}catch(e){console.error(e);process.exitCode=1;}finally{await pg.close();}
