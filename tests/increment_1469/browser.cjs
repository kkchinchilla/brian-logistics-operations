// Real built application, mocked backend, no production requests or records.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'_screenshots');fs.mkdirSync(out,{recursive:true});
const fixture=fs.readFileSync(path.join(root,'tests/increment_1421/fixture.js'),'utf8');
function backend(actor){return fixture+`
 const f=attendanceFixture1421;f.state.actor=${JSON.stringify(actor)};
 f.tables.profiles.push({id:'owner',display_name:'測試管理員',role:'dispatcher',active:true});
 f.db.auth.getSession=async()=>({data:{session:{user:{id:f.state.actor}}}});
 const original=f.db.rpc;let revision=1;
 let catalog=[['日配','日',3],['OC','OC',3],['鮮二','鮮二',3],['冷凍','冷凍',4],['低鮮','低鮮',4]].map(([key,prefix,default_slots])=>({key,label:key,prefix,default_slots,active:true,open_dates:key==='日配'?1:0,templates:0}));
 const saved={};f.state.layoutFailure=false;f.state.saveFailure=false;f.state.closed=false;
 const groups=day=>catalog.filter(g=>g.active).map(g=>({key:g.key,label:g.label,prefix:g.prefix,base:g.default_slots,count:saved[day]?.[g.key]||g.default_slots}));
 f.db.rpc=async(name,args)=>{
  if(name==='dashboard_get_capabilities')return {data:{increment:'1.4.6',can_manage_finance:f.state.actor==='owner'}};
  if(name==='dashboard_get_attendance_day_state')return {data:{closed:f.state.closed,closed_at:f.state.closed?'2026-10-25':null}};
  if(name==='dashboard_get_attendance_layout')return f.state.missingLayout?{error:{code:'PGRST202',message:'Missing function'}}:f.state.layoutFailure?{error:{message:'Synthetic layout failure'}}:{data:{groups:groups(args.p_date),shared_groups:groups(null),revision,closed:f.state.closed}};
  if(name==='dashboard_get_attendance_board_settings')return {data:{groups:groups(args.p_date),catalog,revision,closed:f.state.closed,used:{'日配':3,'OC':1,'鮮二':1,'冷凍':2,'低鮮':1}}};
  if(name==='dashboard_save_attendance_board_groups'||name==='dashboard_save_attendance_columns'){
   f.state.calls.push({rpc:name,args});
   if(f.state.saveFailure)return {error:{message:'表格設定已變更，請重新載入後再試'}};
   if(name==='dashboard_save_attendance_board_groups'){catalog=args.p_groups.map(g=>({...g,open_dates:g.key==='日配'?1:0,templates:0}));revision++;}
   else saved[args.p_service_date]=args.p_counts;
   return {data:{revision}};
  }
  return original(name,args);
 };
 const db=f.db;
`}
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});let checks=0;
 const ok=name=>{checks++;console.log('PASS:',name);};
 try{
  for(const actor of ['owner','supervisor','driver-one']){
   const context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'Asia/Taipei'}),page=await context.newPage(),errors=[],external=[];
   page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
   await page.clock.setFixedTime(new Date('2026-10-25T04:00:00Z'));
   await context.route('**/*',async route=>{
    const url=new URL(route.request().url());if(url.hostname!=='huoyitong.test'){external.push(url.href);return route.abort();}
    const file=path.join(root,'dist',decodeURIComponent(url.pathname));if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
    await route.fulfill({status:200,body:file.endsWith('/js/config.js')?backend(actor):fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
   });
   await page.goto('http://huoyitong.test/ui-attendance.html');await page.waitForSelector(actor==='driver-one'?'.driver-card':'.attendance-matrix');
   if(actor!=='owner'){
    assert.equal(await page.locator('#adjust-slots:visible').count(),0);await page.evaluate(()=>AttendanceBoardSettings1469.open('2026-10-25'));assert.equal(await page.locator('#board-settings1469').count(),0);
    if(actor==='supervisor')assert.equal(await page.locator('#template-open:visible,#new-run:visible').count(),2);
    ok(actor+' keeps existing work permissions and cannot open table settings');
   }else{
    const before=await page.locator('[data-run="1"]').first().textContent();
    await page.locator('#adjust-slots').click();await page.waitForSelector('#board-settings1469');
    for(const width of [1366,1024,736,390,320]){
     await page.setViewportSize({width,height:900});await page.evaluate(()=>document.fonts.ready);
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
     assert(await page.evaluate(()=>{const d=document.querySelector('#board-settings1469'),b=d.getBoundingClientRect(),f=d.querySelector('.board-settings-footer').getBoundingClientRect(),s=d.querySelector('.board-settings-body');return b.left>=0&&b.right<=innerWidth+1&&f.bottom<=innerHeight+1&&s.scrollWidth<=s.clientWidth+1;}),'settings content contains its own horizontal preview');
     if([1366,390].includes(width))await page.screenshot({path:path.join(out,'settings-'+width+'.png')});
    }
    ok('desktop/mobile workspace and footer fit 320–1366 px');
    await page.setViewportSize({width:1366,height:900});
    await page.locator('[data-group="日配"] [data-board-action="retire"]').click();assert.match(await page.locator('#board-settings-error').textContent(),/未結案/);ok('occupied group explains retirement blocker');
    await page.locator('[data-group="日配"] [data-group-field="label"]').fill('OC');await page.locator('[data-board-action="review"]').click();assert.match(await page.locator('#board-settings-error').textContent(),/重複/);
    await page.locator('[data-group="日配"] [data-group-field="label"]').fill('日配新版');
    await page.locator('[data-group="日配"] [data-group-field="prefix"]').fill('日新');
    await page.locator('[data-group="日配"] [data-board-action="down"]').click();
    assert.equal(await page.locator('.board-group-row').first().getAttribute('data-group'),'OC');
    await page.locator('[data-board-action="add"]').click();const added=page.locator('.board-group-row').last();
    await added.locator('[data-group-field="label"]').fill('加開');await added.locator('[data-group-field="prefix"]').fill('加');await added.locator('[data-group-field="default_slots"]').fill('2');
    await page.locator('[data-board-action="review"]').click();assert.match(await page.locator('.board-change-list').textContent(),/日配新版/);
    assert.match(await page.locator('.board-settings-scope').textContent(),/已結案日期/);assert.match(await page.locator('.board-settings-preview').textContent(),/加開/);
    await page.screenshot({path:path.join(out,'review-desktop.png')});
    await page.evaluate(()=>attendanceFixture1421.state.saveFailure=true);await page.locator('[data-board-action="save"]').click();await page.waitForSelector('#board-settings-error:not([hidden])');
    assert.match(await page.locator('#board-settings-error').textContent(),/已變更/);assert.equal(await page.locator('#board-settings1469').count(),1);
    await page.evaluate(()=>attendanceFixture1421.state.saveFailure=false);await page.locator('[data-board-action="save"]').click();await page.waitForSelector('#board-settings1469',{state:'detached'});
    await page.waitForFunction(()=>document.querySelector('.attendance-matrix thead').textContent.includes('日配新版'));
    assert.equal(await page.locator('[data-run="1"]').first().textContent(),before);assert.equal(await page.locator('.attendance-matrix tr.category th').nth(2).textContent(),'OC');
    assert.equal(await page.evaluate(()=>document.querySelector('.app-shell').inert),false);ok('rename, order and new group save after review without moving assignments; failed save retains draft');
    await page.locator('#adjust-slots').click();await page.waitForSelector('#board-settings1469');
    assert.equal(await page.locator('[data-group="日配"] [data-group-field="label"]').inputValue(),'日配新版');
    await page.locator('[data-board-action="daily"]').click();assert.equal(await page.locator('[data-group="日配"] [data-board-action="minus"]').isDisabled(),true);
    await page.locator('[data-group="OC"] [data-board-action="plus"]').click();await page.locator('[data-board-action="review"]').click();assert.match(await page.locator('.board-settings-scope').textContent(),/2026-10-25/);
    await page.locator('[data-board-action="save"]').click();await page.waitForSelector('#board-settings1469',{state:'detached'});
    await page.waitForFunction(()=>document.querySelector('.attendance-matrix tr.category th:nth-child(3)').colSpan===8);ok('daily count save affects selected date and protects occupied columns');
    await page.locator('#adjust-slots').click();await page.waitForSelector('#board-settings1469');await page.locator('[data-group="OC"] [data-group-field="label"]').fill('未儲存');await page.keyboard.press('Escape');await page.waitForSelector('#board-settings1469',{state:'detached'});
    assert(!await page.locator('.attendance-matrix thead').textContent().then(x=>x.includes('未儲存')));ok('cancel discards draft and restores board focus');
    await page.evaluate(async()=>{attendanceFixture1421.state.closed=true;await fetchBoard();});await page.locator('#adjust-slots').click();await page.waitForSelector('#board-settings1469');await page.locator('[data-board-action="daily"]').click();assert.equal(await page.locator('#board-settings-save').isDisabled(),true);assert.match(await page.locator('.board-settings-intro').textContent(),/已結案/);await page.keyboard.press('Escape');ok('closed-date daily editor is read-only while shared settings remain available');
    await page.evaluate(async()=>{attendanceFixture1421.state.layoutFailure=true;await fetchBoard();});assert.equal(await page.locator('#new-run').isDisabled(),true);assert.equal(await page.locator('.attendance-matrix').count(),0);await page.evaluate(()=>attendanceFixture1421.state.layoutFailure=false);await page.locator('#retry-layout1469').click();await page.waitForSelector('.attendance-matrix');ok('metadata failure blocks editing and retry restores the board');
    await page.evaluate(async()=>{attendanceFixture1421.state.missingLayout=true;await fetchBoard();});assert.equal(await page.locator('.attendance-matrix').count(),0);
    await page.evaluate(async()=>{window.REVIEW_ATTENDANCE_LAYOUT_COMPAT=true;await fetchBoard();});assert.equal(await page.locator('.attendance-matrix').count(),1);assert.equal(await page.locator('#adjust-slots:visible').count(),0);ok('only the separate reviewer compatibility flag allows the old schema and hides unavailable settings');
   }
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();
  }
  console.log('RESULT: '+checks+' attendance settings browser checks passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
