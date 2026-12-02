// Real attendance form + current migrations in isolated PGlite. Fictional data only.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {PGlite} from '@electric-sql/pglite';
import {setup,migration,id} from '../increment_1471/setup.mjs';
const pg=new PGlite(),root=new URL('../../',import.meta.url);let dom,checks=0;
const ok=name=>{checks++;console.log('PASS:',name);};
try{
 await pg.exec(setup());await pg.exec(migration('1471'));await pg.exec(migration('1473'));
 await pg.exec(`SELECT set_config('request.jwt.claim.sub','${id(2)}',false);SET ROLE authenticated;
 INSERT INTO delivery_temperature_zones(name) VALUES('常溫');
 INSERT INTO delivery_regions(id,name) VALUES(1,'Synthetic region');
 INSERT INTO vehicles(id,plate_number) VALUES(1,'TEST-ONLY');
 INSERT INTO routes(id,route_name,temperature_zone,delivery_region_id,default_start_time,default_end_time)
 VALUES(1,'歷史時段測試','常溫',1,'06:00','07:00'),(2,'無時段測試','常溫',1,null,null);
 INSERT INTO routes(id,route_name,temperature_zone,delivery_region_id,active) VALUES(3,'停用測試','常溫',1,false);`);
 const routeRows=(await pg.query('SELECT id,route_name,temperature_zone,active,default_start_time,default_end_time FROM routes ORDER BY id')).rows;
 const driverRows=(await pg.query("SELECT id,display_name,role,active FROM profiles WHERE role='driver'")).rows;
 const vehicleRows=(await pg.query('SELECT id,plate_number,active FROM vehicles')).rows;
 const writes=[];
 const db={from(table){assert.equal(table,'runs');return {async insert(payload){
  writes.push(JSON.parse(JSON.stringify(payload)));
  try{
   const keys=Object.keys(payload),result=await pg.query(`INSERT INTO runs(${keys.join(',')}) VALUES(${keys.map((_,i)=>'$'+(i+1)).join(',')}) RETURNING id`,keys.map(k=>payload[k]));
   return {data:result.rows,error:null};
  }catch(error){return {data:null,error};}
 }}}};
 dom=new JSDOM('<div id="message" hidden></div><div id="modal"><h2 id="modal-title"></h2><div id="modal-fields"></div><div id="modal-error"></div><button id="modal-cancel"></button><button id="modal-save"></button></div>');
 const context={console,document:dom.window.document,db,DashboardSession:{verify:async()=>null},refreshed:0};context.window=context;
 vm.createContext(context);
 const run=code=>vm.runInContext(code,context),el=id=>dom.window.document.getElementById(id);
 for(const file of ['production-common.js','production-attendance.js','attendance-templates-143.js','vehicle-bindings-144.js'])run(fs.readFileSync(new URL('js/'+file,root),'utf8'));
 // Incomplete legacy rows exist only in this read fixture; production writes still validate zones.
 const lookup=[...routeRows,{id:90,route_name:'缺少溫層測試',active:true,temperature_zone:null},{id:91,route_name:'空白溫層測試',active:true,temperature_zone:'   '}];
 run(`currentProfile={role:'dispatcher'};scheduleReady=true;slotReady=true;boardDate='2026-12-03';
 routes=${JSON.stringify(lookup)};drivers=${JSON.stringify(driverRows)};vehicles=${JSON.stringify(vehicleRows)};
 attendanceGroups=[{name:'日配',label:'日配',prefix:'日',base:2}];slotCounts={'日配':2};
 fetchBoard=async()=>{window.refreshed++};scheduleEditor();`);
 assert(el('plan-route'),'Add trip opens even when an active route lacks saved times');
 assert.deepEqual([...el('plan-route').options].map(x=>x.value),['','1','2']);
 ok('dropdown includes timed and untimed active routes, excluding inactive or blank-zone routes');
 assert.doesNotMatch(el('modal-fields').textContent,/預計時間|起迄時間/);
 el('plan-route').value='2';el('plan-driver').value=id(3);el('plan-vehicle').value='1';
 el('plan-category').value='日配';el('plan-category').onchange();el('plan-slot').value='1';el('plan-notes').value='Synthetic UI submission';
 await el('modal-save').onclick();assert.equal(el('modal-error').textContent,'');assert(!el('modal').classList.contains('open'));
 const saved=(await pg.query('SELECT * FROM runs WHERE route_id=2')).rows[0];assert(saved);assert.equal(saved.driver_id,id(3));assert.equal(saved.vehicle_id,1);assert.equal(saved.attendance_category,'日配');assert.equal(saved.attendance_slot_index,1);
 assert.equal(saved.planned_start_time,null);assert.equal(saved.planned_end_time,null);
 assert(!Object.hasOwn(writes[0],'planned_start_time'));assert(!Object.hasOwn(writes[0],'planned_end_time'));assert.equal(context.refreshed,1);
 ok('actual form submission schedules an untimed route without invented hours');
 run(`scheduleEditor(${JSON.stringify(saved)})`);assert.equal(el('plan-route').value,'2');run('closeModal()');
 ok('editing an existing untimed trip retains its selected route');
 await pg.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub','${id(1)}',false);SET ROLE authenticated;SELECT dashboard_delete_route(2,0);`);
 run(`routes.find(r=>r.id===2).active=false;scheduleEditor(${JSON.stringify(saved)})`);
 assert.equal(el('plan-route').value,'2');assert.match(el('plan-route').selectedOptions[0].textContent,/僅保留此趟次/);run('closeModal();scheduleEditor()');
 assert(![...el('plan-route').options].some(x=>x.value==='2'));run('closeModal()');
 ok('a deleted route remains selected on its retained trip but is absent from new-trip choices');
 // Continue the prior optional-time UI cases with their original read fixture.
 run('routes.find(r=>r.id===2).active=true');
 run('routes=routes.filter(r=>r.id!==1);scheduleEditor()');assert(el('modal').classList.contains('open'));assert.equal(el('plan-route').options.length,2);run('closeModal()');
 ok('a catalog with only untimed eligible routes can still open Add trip');
 run("routes=routes.filter(r=>r.id!==2);scheduleEditor()");assert(!el('modal').classList.contains('open'));assert.match(el('message').textContent,/配送溫層/);assert.doesNotMatch(el('message').textContent,/時間/);
 ok('empty eligible catalog explains the remaining requirements without asking for times');
 run(`routes=${JSON.stringify(routeRows)};closeout={closed_at:'2026-12-03'};scheduleEditor()`);assert(!el('modal').classList.contains('open'));assert.match(el('message').textContent,/已結案/);
 run("closeout=null;currentProfile={role:'driver'};scheduleEditor()");assert(!el('modal').classList.contains('open'));assert.equal(writes.length,1);
 assert.equal((await pg.query('SELECT default_start_time::text FROM routes WHERE id=1')).rows[0].default_start_time,'06:00:00');
 ok('closed-date/driver protections and historical route times are preserved');
 console.log('RESULT: '+checks+' attendance route regression checks passed');
}catch(e){console.error(e);process.exitCode=1;}finally{dom?.window.close();await pg.close();}
