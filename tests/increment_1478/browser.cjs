// Actual built pages with fictional data and all external traffic blocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),backend=require('../increment_1475/backend.cjs');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'_screenshots');fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});let checks=0;
 const ok=s=>{checks++;console.log('PASS:',s);};
 try{for(const actor of ['owner','supervisor','driver-one']){
  const context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'Asia/Taipei'}),page=await context.newPage(),errors=[],external=[];
  let discard=false;page.on('dialog',d=>discard?d.accept():d.dismiss());page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.hostname!=='huoyitong.test'){external.push(u.href);return route.abort();}
   const file=path.join(root,'dist',decodeURIComponent(u.pathname));if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
   const fixture=backend(actor)+`\nattendanceFixture1421.tables.driver_day_templates.push({driver_id:'driver-two',rows:[{category:'冷凍',slot_index:2,route_id:2,vehicle_id:2}],revision:4});`;
   return route.fulfill({body:file.endsWith('/js/config.js')?fixture:fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('http://huoyitong.test/ui-attendance.html?date=2026-12-03');await page.waitForSelector('#page');
  if(actor==='driver-one'){
   await page.waitForSelector('#driver-content');assert.equal(await page.locator('#template-open,#plan-panel').count(),0);ok('driver remains read-only with no scheduling controls');
  }else{
   const ready=id=>page.waitForFunction(id=>plan143.open&&!plan143.busy&&plan143.driver===id,id);
   const absent=async()=>{assert.equal(await page.locator('#template-kind,#shared-template,#shared-template-name,[data-plan-action="copy-shared"]').count(),0);assert.doesNotMatch(await page.locator('#plan-panel').textContent(),/共用|範本類型|範本名稱/);};
   await page.locator('#template-open').click();await ready('driver-one');await absent();
   assert.equal(await page.locator('.plan-topbar select').count(),1);assert.equal(await page.locator('[data-template-field="route_id"]').inputValue(),'1');
   for(const width of [1366,1024,768,390,320]){
    await page.setViewportSize({width,height:844});await page.evaluate(()=>document.fonts.ready);
    assert(await page.evaluate(()=>{const p=document.querySelector('#plan-panel').getBoundingClientRect(),c=document.querySelector('#plan-content');return document.documentElement.scrollWidth<=innerWidth+1&&p.left>=-1&&p.right<=innerWidth+1&&p.bottom<=innerHeight+1&&c.scrollWidth<=c.clientWidth+1;}));
    await page.locator('[data-plan-action="save"]').scrollIntoViewIfNeeded();
    if(actor==='owner'&&[1366,390].includes(width))await page.screenshot({path:path.join(out,'driver-template-'+width+'.png')});
   }
   ok(actor+': dialog opens directly to a driver, with no shared controls, and fits desktop/mobile');
   await page.locator('[data-plan-action="remove"]').click();await page.locator('#template-driver').selectOption('driver-two');
   assert.equal(await page.locator('#template-driver').inputValue(),'driver-one');assert.equal(await page.locator('.plan-route-row').count(),0);
   discard=true;await page.locator('#template-driver').selectOption('driver-two');await ready('driver-two');discard=false;
   assert.equal(await page.locator('[data-template-field="route_id"]').inputValue(),'2');assert.equal(await page.locator('[data-template-field="slot_index"]').inputValue(),'2');
   await page.locator('[data-plan-action="save"]').click();await page.waitForFunction(()=>document.querySelector('.plan-status').textContent.includes('已儲存版本 5'));
   const saved=await page.evaluate(()=>attendanceFixture1421.state.calls.filter(c=>c.rpc==='dashboard_save_day_template'));
   assert.equal(saved.length,1);assert.equal(saved[0].args.p_driver_id,'driver-two');assert.equal(saved[0].args.p_expected_revision,4);assert.equal(saved[0].args.p_rows[0].route_id,2);
   assert.deepEqual(await page.evaluate(()=>attendanceFixture1421.tables.driver_day_templates.find(t=>t.driver_id==='driver-one').rows),[{category:'日配',slot_index:1,route_id:1,vehicle_id:1}]);
   ok(actor+': driver switching honors dirty confirmation, loads the correct template and saves only the selected driver');
   await page.locator('[data-plan-tab="apply"]').click();await page.waitForSelector('[data-plan-date="2026-12-03"]');await page.locator('[data-plan-date="2026-12-03"]').click();
   await page.locator('#template-driver').selectOption('driver-one');await ready('driver-one');assert(await page.locator('[data-plan-action="apply"]').isDisabled());
   await page.locator('[data-plan-date="2026-12-03"]').click();await page.locator('[data-plan-action="apply"]').click();await page.waitForSelector('#plan-panel.show',{state:'hidden'});
   const applied=await page.evaluate(()=>attendanceFixture1421.state.calls.find(c=>c.rpc==='dashboard_apply_day_template'));
   assert.equal(applied.args.p_driver_id,'driver-one');assert.equal(applied.args.p_template_revision,1);assert(!('p_template_id' in applied.args));assert.deepEqual(applied.args.p_dates,['2026-12-03']);
   const calls=await page.evaluate(()=>attendanceFixture1421.state.calls);assert(!calls.some(c=>/shared/.test(c.rpc||'')));
   assert(calls.filter(c=>c.table==='driver_day_templates').every(c=>c.filters.some(([k,v])=>k==='driver_id'&&!!v)));
   ok(actor+': changing the apply driver resets selected dates; only the personal RPC and scoped template queries are used');
   await page.goto('http://huoyitong.test/ui-attendance.html?template_driver=driver-two');await ready('driver-two');await absent();assert.equal(await page.locator('[data-template-field="route_id"]').inputValue(),'2');
   await page.goto('http://huoyitong.test/ui-attendance.html?template_id=retired-shared-template');await page.waitForSelector('.attendance-matrix');assert.equal(await page.locator('#plan-panel.show').count(),0);
   ok(actor+': vehicle/dependency driver links still work; retired shared-template links do not reopen a shared editor');
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();
 }
 console.log('RESULT: '+checks+' driver-only template browser checks passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
