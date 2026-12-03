// Disposable database and synthetic identities only.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const pg=new PGlite();let checks=0;
const q=async(sql,args)=>Object.values((await pg.query(sql,args)).rows[0])[0];
const actor=n=>pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(n)}',false);SELECT set_config('request.jwt.claims','{"session_id":"${id(100+n)}"}',false);SET ROLE authenticated;`);
const service=()=>pg.exec('RESET ROLE;SET ROLE service_role;');
const ok=s=>{checks++;console.log('PASS:',s);};
try{
 await pg.exec(setup());for(const n of ['1471','1473','1475','1476','1477','1478','1479'])await pg.exec(migration(n));
 await pg.exec(`INSERT INTO auth.users(id) VALUES('${id(5)}');INSERT INTO profiles(id,display_name,role,active) VALUES('${id(5)}','Other supervisor','dispatcher',true);`);
 for(const n of [1,2,3,5])await pg.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[id(100+n),id(n)]);
 const profiles=await q('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM profiles p');
 await actor(1);const payroll=await q("SELECT dashboard_get_calculated_payroll('2020-01-01')"),roster=await q('SELECT dashboard_get_assignment_accounts()');
 await pg.exec('RESET ROLE');await pg.exec(migration('1481'));
 assert.deepEqual(await q('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM profiles p'),profiles);
 assert.equal(await q('SELECT count(*)::int FROM private.account_admin_members'),1);
 await actor(2);assert.equal((await q('SELECT dashboard_get_capabilities()')).can_manage_finance,false);
 await assert.rejects(()=>q('SELECT dashboard_account_admin_context()'),/管理員/);
 ok('migration preserves profiles and does not promote ordinary supervisors automatically');
 await pg.exec(`RESET ROLE;INSERT INTO private.account_admin_members(account_id,reason) VALUES('${id(2)}','Synthetic authorized promotion');UPDATE profiles SET can_manage_finance=true WHERE id='${id(2)}';`);
 for(const n of [1,2]){
  await actor(n);assert.equal((await q('SELECT dashboard_get_capabilities()')).can_manage_finance,true);
  assert.equal((await q('SELECT dashboard_account_admin_context()')).actor_id,id(n));
  assert.deepEqual(await q("SELECT dashboard_get_calculated_payroll('2020-01-01')"),payroll);
  assert.deepEqual(await q('SELECT dashboard_get_assignment_accounts()'),roster);
  const settings=await q("SELECT dashboard_get_attendance_board_settings('2098-01-01')");
  await q('SELECT dashboard_save_attendance_driver_order($1,$2)',[settings.driver_order_settings.drivers.map(d=>d.id),settings.driver_order_settings.revision]);
 }
 ok('both administrators have the same capabilities, live-session account access, payroll and attendance settings; roster and payroll remain unchanged');
 await actor(2);
 await pg.exec("INSERT INTO delivery_temperature_zones(name) VALUES('常溫');INSERT INTO delivery_regions(id,name) VALUES(1,'Synthetic');INSERT INTO routes(id,route_name,temperature_zone,delivery_region_id) VALUES(1,'Synthetic','常溫',1);INSERT INTO vehicles(id,plate_number) VALUES(1,'ADMIN-TEST');INSERT INTO delivery_region_zone_rates(region_id,zone_name,delivery_fee) VALUES(1,'常溫',150);");
 await q("SELECT dashboard_save_rental_rate('2020-01-01',20,'Synthetic',0)");
 await q("SELECT dashboard_save_assignment_rate('standby',100,0)");
 assert.equal((await q('SELECT dashboard_delete_vehicle(1,0)')).deleted,true);
 assert.equal((await q('SELECT dashboard_delete_route(1,0)')).deleted,true);
 ok('the additional administrator can edit rates and delete vehicles/routes through the existing guarded APIs');
 await service();let users=await q('SELECT dashboard_account_directory($1)',[id(2)]);
 assert(users.find(u=>u.id===id(1)).is_owner);assert(!users.find(u=>u.id===id(2)).is_owner);
 assert.deepEqual(users.filter(u=>u.is_admin).map(u=>u.id).sort(),[id(1),id(2)]);
 await q("SELECT dashboard_account_save($1,$2,'edit','Other renamed','dispatcher',false,'2098-01-01',0)",[id(2),id(5)]);
 users=await q('SELECT dashboard_account_directory($1)',[id(2)]);assert.equal(users.find(u=>u.id===id(5)).payroll_history.length,1);
 for(const n of [1,2]){
  await q("SELECT dashboard_account_apply($1,$2,'password')",[id(2),id(n)]);
  await assert.rejects(()=>q("SELECT dashboard_account_apply($1,$2,'edit','No','driver')",[id(2),id(n)]),/管理員/);
  await assert.rejects(()=>q("SELECT dashboard_account_apply($1,$2,'delete_requested')",[id(2),id(n)]),/管理員/);
 }
 ok('the additional administrator can manage accounts and billing; both admin roles are protected, and audit uses the actual actor');
 await pg.exec('RESET ROLE');assert.equal(await q('SELECT count(*)::int FROM private.account_admin_audit WHERE actor_id=$1',[id(2)]),3);
 await assert.rejects(()=>pg.query('UPDATE profiles SET can_manage_finance=true WHERE id=$1',[id(5)]),/未獲授權/);
 await pg.query("UPDATE profiles SET display_name='Brian' WHERE id=$1",[id(5)]);
 for(const n of [3,5]){
  await actor(n);assert.equal((await q('SELECT dashboard_get_capabilities()')).can_manage_finance,false);
  await assert.rejects(()=>q('SELECT dashboard_account_admin_context()'),/管理員/);
  await assert.rejects(()=>q("SELECT dashboard_get_calculated_payroll('2020-01-01')"),/Brian/);
  await assert.rejects(()=>pg.query('INSERT INTO private.account_admin_members(account_id,reason) VALUES($1,\'forged\')',[id(n)]),/permission/);
  await assert.rejects(()=>pg.query('UPDATE profiles SET can_manage_finance=true WHERE id=$1',[id(n)]),/permission/);
 }
 await service();await assert.rejects(()=>q('SELECT dashboard_account_directory($1)',[id(5)]),/管理員/);
 await assert.rejects(()=>q('SELECT * FROM private.account_admin_members'),/permission/);
 ok('renaming, profile edits, forged actor IDs and ordinary service calls cannot grant administrator membership');
 await actor(2);await pg.exec("SELECT set_config('request.jwt.claims','{\"session_id\":\"revoked\"}',false)");
 await assert.rejects(()=>q('SELECT dashboard_account_admin_context()'),/登入已失效/);
 await pg.exec(`RESET ROLE;UPDATE profiles SET active=false WHERE id='${id(2)}'`);await actor(2);
 await assert.rejects(()=>q('SELECT dashboard_get_capabilities()'),/有效帳號/);
 await service();await assert.rejects(()=>q('SELECT dashboard_account_directory($1)',[id(2)]),/管理員/);
 await pg.exec(`RESET ROLE;UPDATE profiles SET active=true WHERE id='${id(2)}';UPDATE auth.users SET deleted_at=now() WHERE id='${id(2)}'`);await actor(2);
 assert.equal((await q('SELECT dashboard_get_capabilities()')).can_manage_finance,false);
 ok('revoked sessions, inactive profiles and deleted Auth accounts cannot retain administrator access');
 await pg.exec('RESET ROLE;SET ROLE anon;');await assert.rejects(()=>q('SELECT dashboard_get_capabilities()'),/permission/);
 console.log(`RESULT: ${checks} multiple-administrator database groups passed`);
}catch(error){console.error(error.message,error.where||'');process.exitCode=1;}finally{await pg.close();}
