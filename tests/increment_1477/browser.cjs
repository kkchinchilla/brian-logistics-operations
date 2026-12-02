// Actual built UI with a fictional backend; no external network or real accounts.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),backend=require('../increment_1475/backend.cjs');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'_screenshots');fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});let checks=0;
 const ok=s=>{checks++;console.log('PASS:',s);};
 try{for(const actor of ['owner','supervisor']){
  const context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'Asia/Taipei'}),page=await context.newPage(),errors=[],external=[];
  let discard=false,persistedTemplates=null;page.on('dialog',d=>discard?d.accept():d.dismiss());page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.hostname!=='huoyitong.test'){external.push(u.href);return route.abort();}
   const file=path.join(root,'dist',decodeURIComponent(u.pathname));if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
   const fixture=backend(actor)+(persistedTemplates?`\nattendanceFixture1421.tables.driver_day_templates=${JSON.stringify(persistedTemplates)};`:'');
   return route.fulfill({body:file.endsWith('/js/config.js')?fixture:fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
  });
  const ready=()=>page.waitForFunction(()=>plan143.open&&!plan143.busy&&plan143.kind==='driver');
  const open=async()=>{await page.locator('#template-open').click();await page.waitForSelector('#shared-template-name');await page.locator('#template-kind').selectOption('driver');await ready();};
  const remove=()=>page.locator('[data-plan-action="remove"]').click();
  const saves=()=>page.evaluate(()=>attendanceFixture1421.state.calls.filter(c=>c.rpc==='dashboard_save_day_template'));
  const records=()=>page.evaluate(()=>JSON.stringify(Object.fromEntries(Object.entries(attendanceFixture1421.tables).filter(([k])=>k!=='driver_day_templates'))));
  await page.goto('http://huoyitong.test/ui-attendance.html?date=2026-10-25');await page.waitForSelector('#template-open');const before=await records();
  await open();assert.equal(await page.locator('.plan-route-row').count(),1);await remove();
  assert.equal(await page.locator('.plan-route-row').count(),0);assert.match(await page.locator('.plan-rowlist').textContent(),/可儲存空白單日範本/);
  await page.locator('#plan-x').click();assert(await page.locator('#plan-panel').isVisible());assert.equal((await saves()).length,0);
  discard=true;await page.locator('#plan-x').click();discard=false;await open();assert.equal(await page.locator('.plan-route-row').count(),1);
  ok(actor+': removing the last row is an unsaved edit; cancel/discard retains the saved template');
  await remove();await page.evaluate(()=>{attendanceFixture1421.state.templateFailure=true;});await page.locator('[data-plan-action="save"]').click();
  await page.waitForFunction(()=>document.querySelector('#plan-error').textContent.includes('已被其他人更新'));
  assert.equal(await page.locator('.plan-route-row').count(),0);assert.equal(await page.evaluate(()=>plan143.dirty),true);
  assert.equal(await page.evaluate(()=>attendanceFixture1421.tables.driver_day_templates[0].rows.length),1);
  await page.evaluate(()=>{attendanceFixture1421.state.templateFailure=false;attendanceFixture1421.state.templateHold=new Promise(r=>window.releaseTemplate=r);});
  await page.locator('[data-plan-action="save"]').click();assert(await page.locator('[data-plan-action="save"]').isDisabled());await page.keyboard.press('Escape');assert(await page.locator('#plan-panel').isVisible());
  await page.evaluate(()=>{releaseTemplate();attendanceFixture1421.state.templateHold=null;});await page.waitForFunction(()=>document.querySelector('#plan-error').textContent.includes('空白單日範本已儲存'));
  const sent=await saves();assert.equal(sent.length,2);assert.deepEqual(sent.at(-1).args,{p_driver_id:'driver-one',p_rows:[],p_expected_revision:1});
  assert.equal(await page.evaluate(()=>plan143.dirty),false);assert.equal(await records(),before);
  ok(actor+': failed save keeps the empty draft; successful save sends [] for the same driver and preserves attendance; busy save cannot duplicate or close');
  persistedTemplates=await page.evaluate(()=>attendanceFixture1421.tables.driver_day_templates);
  await page.locator('#plan-x').click();await open();assert.equal(await page.locator('.plan-route-row').count(),0);assert.match(await page.locator('.plan-rowlist').textContent(),/已儲存空白單日範本/);
  await page.reload();await page.waitForSelector('#template-open');await open();assert.equal(await page.locator('.plan-route-row').count(),0);assert.match(await page.locator('.plan-status').textContent(),/已儲存版本 2/);
  for(const width of [1366,1024,768,390,320]){
   await page.setViewportSize({width,height:844});
   assert(await page.evaluate(()=>{const p=document.querySelector('#plan-panel').getBoundingClientRect(),c=document.querySelector('#plan-content');return document.documentElement.scrollWidth<=innerWidth+1&&p.left>=-1&&p.right<=innerWidth+1&&p.bottom<=innerHeight+1&&c.scrollWidth<=c.clientWidth+1;}));
   await page.locator('[data-plan-action="save"]').scrollIntoViewIfNeeded();assert(await page.locator('[data-plan-action="save"]').isVisible());
   if(actor==='owner'&&[1366,390].includes(width))await page.screenshot({path:path.join(out,'empty-driver-template-'+width+'.png')});
  }
  await page.locator('[data-plan-tab="apply"]').click();await page.waitForSelector('[data-plan-date="2026-10-25"]');await page.locator('[data-plan-date="2026-10-25"]').click();
  assert(await page.locator('[data-plan-action="apply"]').isDisabled());assert.match(await page.locator('#plan-content').textContent(),/沒有預排趟次/);
  assert.equal(await page.evaluate(()=>attendanceFixture1421.state.calls.filter(c=>c.rpc==='dashboard_apply_day_template').length),0);
  ok(actor+': saved empty template survives reopening and page reload, fits mobile/desktop, and cannot apply to dates');
  await page.locator('[data-plan-tab="template"]').click();await ready();await page.locator('[data-plan-action="add"]').click();await page.locator('[data-plan-action="save"]').click();
  assert.match(await page.locator('#plan-error').textContent(),/請填妥/);assert.equal((await saves()).length,0);
  await page.locator('[data-template-field="route_id"]').selectOption('1');await page.locator('[data-template-field="vehicle_id"]').selectOption('1');await page.locator('[data-plan-action="save"]').click();
  await page.waitForFunction(()=>document.querySelector('.plan-status').textContent.includes('已儲存版本 3'));assert.equal((await saves()).at(-1).args.p_rows.length,1);
  await page.locator('#template-driver').selectOption('');await ready();await page.locator('[data-plan-action="save"]').click();assert.match(await page.locator('#plan-error').textContent(),/請選擇司機/);
  await page.locator('#template-kind').selectOption('shared');await page.waitForSelector('#shared-template-name');await page.locator('#shared-template-name').fill('空白共用測試');await page.locator('[data-plan-action="save"]').click();assert.match(await page.locator('#plan-error').textContent(),/共用範本請至少建立一趟/);
  assert.equal(await page.evaluate(()=>attendanceFixture1421.state.calls.filter(c=>c.rpc==='dashboard_save_shared_day_template').length),0);
  ok(actor+': adding trips back works; incomplete rows, missing driver and empty shared templates remain blocked');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();
 }
 console.log('RESULT: '+checks+' empty-template browser checks passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
