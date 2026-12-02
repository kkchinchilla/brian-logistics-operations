// Real built UI, fictional backend; database rules exercised separately.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),backend=require('./backend.cjs');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'_screenshots');fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});let checks=0;
 const ok=n=>{checks++;console.log('PASS:',n);};
 try{for(const actor of ['owner','supervisor','driver-one']){
  const context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'Asia/Taipei'}),page=await context.newPage(),errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));let discard=false;page.on('dialog',d=>discard?d.accept():d.dismiss());
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.hostname!=='huoyitong.test'){external.push(u.href);return route.abort();}
   const file=path.join(root,'dist',decodeURIComponent(u.pathname));if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
   return route.fulfill({body:file.endsWith('/js/config.js')?backend(actor):fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('http://huoyitong.test/ui-attendance.html?date=2026-12-03');
  if(actor==='driver-one'){
   await page.waitForSelector('#page');assert.equal(await page.locator('#template-open').count(),0);assert.equal(await page.locator('[data-add]').count(),0);ok('driver remains read-only with no template management');
  }else{
   await page.waitForSelector('[data-add][data-category="日配"]');
   await page.locator('[data-add][data-category="日配"]').first().click();
   assert.deepEqual(await page.locator('#cell-route option').evaluateAll(xs=>xs.filter(x=>/^\d+$/.test(x.value)).map(x=>x.value)),['1','3']);
   assert.deepEqual(await page.locator('#cell-route option').evaluateAll(xs=>xs.filter(x=>['standby','learning','follow_along'].includes(x.value)).map(x=>x.value)),['standby','follow_along','learning']);
   await page.locator('#modal-cancel').click();
   await page.locator('[data-add][data-category="冷凍"]').first().click();assert.deepEqual(await page.locator('#cell-route option').evaluateAll(xs=>xs.filter(x=>/^\d+$/.test(x.value)).map(x=>x.value)),['2']);await page.locator('#modal-cancel').click();
   await page.locator('[data-add][data-category="鮮二"]').first().click();assert.equal(await page.locator('#cell-route option').evaluateAll(xs=>xs.filter(x=>/^\d+$/.test(x.value)).length),0);assert.match(await page.locator('#modal-fields').textContent(),/目前沒有/);await page.locator('#modal-cancel').click();
   await page.evaluate(()=>editAttendanceCell145('driver-one','日配',1,{id:99,driver_id:'driver-one',service_date:boardDate,attendance_category:'日配',attendance_slot_index:1,route_id:2,vehicle_id:1,status:'assigned'}));
   assert.equal(await page.locator('#cell-route').inputValue(),'2');assert.deepEqual(await page.locator('#cell-route option').evaluateAll(xs=>xs.filter(x=>/^\d+$/.test(x.value)).map(x=>x.value)),['1','2','3']);await page.locator('#modal-cancel').click();
   ok(actor+': + matches displayed group name to temperature, excludes inactive routes, preserves special duties and explains empty results');
   await page.locator('#template-open').click();await page.waitForSelector('#shared-template-name');
   assert.equal(await page.locator('#template-driver').isVisible(),false);
   await page.locator('#shared-template-name').fill('測試共用常溫班');await page.locator('[data-plan-action="add"]').click();
   assert.equal(await page.locator('#shared-template-name').inputValue(),'測試共用常溫班');
   await page.locator('[data-template-field="route_id"]').selectOption('1');await page.locator('[data-template-field="vehicle_id"]').selectOption('1');
   for(const width of [1366,1024,736,390,320]){
    await page.setViewportSize({width,height:844});await page.evaluate(()=>document.fonts.ready);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert(await page.evaluate(()=>{const p=document.querySelector('#plan-panel'),r=p.getBoundingClientRect(),c=document.querySelector('#plan-content');return r.left>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&c.scrollWidth<=c.clientWidth+1;}));
    if(actor==='owner'&&[1366,390].includes(width))await page.screenshot({path:path.join(out,'shared-template-'+width+'.png')});
   }
   await page.keyboard.press('Escape');assert(await page.locator('#plan-panel').isVisible()); // dismiss dirty confirmation
   await page.evaluate(()=>{attendanceFixture1421.state.templateHold=new Promise(r=>window.releaseTemplate=r);});
   await page.locator('[data-plan-action="save"]').click();assert(await page.locator('[data-plan-action="save"]').isDisabled());await page.keyboard.press('Escape');assert(await page.locator('#plan-panel').isVisible());
   await page.evaluate(()=>{releaseTemplate();attendanceFixture1421.state.templateHold=null;});await page.waitForFunction(()=>document.querySelector('.plan-status').textContent.includes('已儲存版本 1'));
   const saved=await page.evaluate(()=>attendanceFixture1421.state.calls.filter(c=>c.rpc==='dashboard_save_shared_day_template'));
   assert.equal(saved.length,1);assert.equal(saved[0].args.p_name,'測試共用常溫班');assert(!('p_driver_id' in saved[0].args));
   ok(actor+': named template saves without a driver; draft survives row edits and small screens; dirty/busy/double-submit guards work');
   await page.locator('[data-plan-tab="apply"]').click();assert.match(await page.locator('#plan-content').textContent(),/選擇套用司機/);
   await page.locator('#template-driver').selectOption('driver-two');await page.waitForSelector('[data-plan-date="2026-12-03"]');await page.locator('[data-plan-date="2026-12-03"]').click();
   if(actor==='owner')await page.screenshot({path:path.join(out,'apply-390.png')});
   await page.locator('[data-plan-action="apply"]').click();await page.waitForSelector('#plan-panel.show',{state:'hidden'});
   const applied=await page.evaluate(()=>attendanceFixture1421.state.calls.find(c=>c.rpc==='dashboard_apply_shared_day_template'));
   assert.equal(applied.args.p_driver_id,'driver-two');assert.equal(applied.args.p_template_id,saved[0].args.p_id);
   await page.locator('#template-open').click();await page.waitForSelector('#shared-template-name');await page.locator('#shared-template').selectOption(saved[0].args.p_id);
   await page.waitForFunction(()=>document.querySelector('#shared-template-name')?.value==='測試共用常溫班');assert.equal(await page.locator('[data-template-field="route_id"]').inputValue(),'1');
   ok(actor+': apply requires explicit target driver; saved unbound template reloads independently');
   await page.locator('#template-kind').selectOption('driver');await page.waitForSelector('[data-plan-action="copy-shared"]');assert.equal(await page.locator('[data-template-field="route_id"]').inputValue(),'1');
   await page.locator('[data-plan-action="copy-shared"]').click();assert.equal(await page.locator('#template-driver').isVisible(),false);assert.equal(await page.locator('[data-template-field="route_id"]').inputValue(),'1');
   await page.locator('#shared-template-name').fill('另存測試');await page.evaluate(()=>attendanceFixture1421.state.templateFailure=true);await page.locator('[data-plan-action="save"]').click();await page.waitForFunction(()=>document.querySelector('#plan-error').textContent.includes('已被其他人更新'));assert.equal(await page.locator('#shared-template-name').inputValue(),'另存測試');assert.equal(await page.locator('[data-template-field="route_id"]').inputValue(),'1');
   discard=true;await page.locator('#plan-x').click();assert.equal(await page.locator('#plan-panel').isVisible(),false);
   ok(actor+': personal templates remain available; copy as shared and stale-save errors preserve draft');
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();
 }
 console.log('RESULT: '+checks+' attendance template browser checks passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
