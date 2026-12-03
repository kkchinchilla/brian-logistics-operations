// Actual built pages; all accounts and records are synthetic, with external requests blocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),base=require('../increment_1479/backend.cjs');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'_screenshots');fs.mkdirSync(out,{recursive:true});
const backend=actor=>base(actor)+`
(()=>{
 const f=attendanceFixture1421;
 f.tables.profiles.push({id:'admin-two',display_name:'第二位管理員',role:'dispatcher',active:true,is_admin:true},
  {id:'inactive-admin',display_name:'停用管理員',role:'dispatcher',active:false,is_admin:true});
 f.tables.profiles.find(p=>p.id==='owner').is_admin=true;
 for(const [i,driver] of ['owner','admin-two','inactive-admin'].entries())f.tables.runs.push({id:1482+i,driver_id:driver,service_date:'2026-10-25',route_id:1,vehicle_id:1,status:'assigned',attendance_category:'日配',attendance_slot_index:1});
 const rpc=f.db.rpc;f.db.rpc=async(name,args)=>{
  if(name==='dashboard_get_capabilities')return {data:{increment:'1.4.6',can_manage_finance:['owner','admin-two'].includes(f.state.actor)}};
  if(name==='dashboard_get_assignment_accounts')return {data:f.tables.profiles.map(p=>({...p,is_admin:!!p.is_admin}))};
  if(name==='dashboard_get_attendance_board_settings'){
   const r=await rpc('dashboard_get_attendance_layout',args);
   return {data:{...r.data,catalog:r.data.groups.map(g=>({...g,default_slots:g.base,active:true})),used:{},driver_order_settings:{revision:1,drivers:f.tables.profiles.filter(p=>!p.is_admin).map(p=>({id:p.id,label:p.display_name,active:p.active}))}}};
  }
  return rpc(name,args);
 };
})();
`;
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});let checks=0;
 try{for(const actor of ['owner','admin-two','supervisor']){
  const context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'Asia/Taipei'}),page=await context.newPage(),errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));await page.clock.setFixedTime(new Date('2026-12-03T04:00:00Z'));
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.hostname!=='huoyitong.test'){external.push(url.href);return route.abort();}
   const file=path.join(root,'dist',decodeURIComponent(url.pathname));if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
   return route.fulfill({body:file.endsWith('/js/config.js')?backend(actor):fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('http://huoyitong.test/ui-attendance.html?date=2026-10-25');await page.waitForSelector('.attendance-matrix');
  const before=await page.evaluate(()=>JSON.stringify(attendanceFixture1421.tables.runs));
  for(const layout of ['current','legacy']){
   await page.evaluate(kind=>kind==='legacy'?paintLegacyBoard():paintBoard(),layout);
   for(const width of [1366,390,320]){
    await page.setViewportSize({width,height:900});
    const names=await page.locator('.attendance-matrix tbody td.sticky').allTextContents();
    assert(names.includes('測試主管'));assert(!names.some(n=>n.includes('管理員')));
    assert.equal(await page.locator('.attendance-supervisor').textContent(),'測試主管');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(actor==='admin-two'&&layout==='current'&&width!==320)await page.screenshot({path:path.join(out,'admin-excluded-'+width+'.png'),fullPage:true});
   }
  }
  await page.evaluate(()=>paintBoard());await page.setViewportSize({width:1366,height:900});
  await page.locator('#filter').fill('管理員');assert.equal(await page.locator('.attendance-supervisor').count(),0);await page.locator('#filter').fill('');
  await page.locator('#new-run').click();const choices=await page.locator('#plan-driver option').evaluateAll(xs=>xs.map(x=>x.value));assert(choices.includes('supervisor'));assert(!choices.some(x=>['owner','admin-two','inactive-admin'].includes(x)));await page.locator('#modal-cancel').click();
  await page.locator('#template-open').click();await page.waitForFunction(()=>plan143.open&&!plan143.busy);const templates=await page.locator('#template-driver option').evaluateAll(xs=>xs.map(x=>x.value));assert(templates.includes('supervisor'));assert(!templates.some(x=>['owner','admin-two','inactive-admin'].includes(x)));await page.locator('#plan-x').click();
  if(actor!=='supervisor'){
   await page.locator('#adjust-slots').click();await page.locator('#board-tab-drivers').click();const order=await page.locator('.board-driver-row1476').evaluateAll(xs=>xs.map(x=>x.dataset.driver));assert(order.includes('supervisor'));assert(!order.some(x=>['owner','admin-two','inactive-admin'].includes(x)));await page.keyboard.press('Escape');
  }else assert.equal(await page.locator('#adjust-slots:visible').count(),0);
  assert.equal(await page.evaluate(()=>JSON.stringify(attendanceFixture1421.tables.runs)),before);
  if(actor!=='supervisor'){
   await page.goto('http://huoyitong.test/ui-monthly.html');await page.waitForSelector('#monthly-body table');assert.match(await page.locator('[data-person="admin-two"]').textContent(),/第二位管理員/);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();checks++;console.log('PASS:',actor,'excludes admins from both attendance layouts and scheduling controls, preserves records and report identity');
 }
 console.log('RESULT: '+checks+' administrator attendance browser groups passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
