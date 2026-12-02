// Actual built pages, fictional backend, no external or production requests.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),backend=require('./backend.cjs');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'_screenshots');fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});let checks=0;
 const ok=n=>{checks++;console.log('PASS:',n);};
 try{for(const actor of ['owner','supervisor','driver-one']){
  const context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'Asia/Taipei'}),page=await context.newPage(),errors=[],external=[];
  let discard=false;page.on('dialog',d=>discard?d.accept():d.dismiss());page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-10-25T04:00:00Z'));
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.hostname!=='huoyitong.test'){external.push(u.href);return route.abort();}
   const file=path.join(root,'dist',decodeURIComponent(u.pathname));if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
   return route.fulfill({status:200,body:file.endsWith('/js/config.js')?backend(actor):fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('http://huoyitong.test/ui-vehicles.html');
  if(actor==='driver-one'){
   await page.waitForFunction(()=>document.body.textContent.includes('車輛綁定由主管管理')||location.pathname.endsWith('ui-attendance.html'));
   assert.equal(await page.locator('[data-vehicle-more]').count(),0);ok('driver has no vehicle management or deletion controls');
  }else{
   await page.waitForSelector('#fleet-table');assert.equal(await page.locator('[data-v="5"]').count(),0);
   if(actor==='supervisor'){
    assert.equal(await page.locator('[data-vehicle-more]').count(),0);await page.locator('[data-v="2"]').first().click();assert.equal(await page.locator('#vehicle-editor-delete1471').count(),0);
    await page.locator('#vlabel').fill('主管更新');await page.locator('#modal-save').click();await page.waitForSelector('#modal.open',{state:'hidden'});assert.match(await page.locator('#fleet-table').textContent(),/主管更新/);ok('supervisor can edit and manage bindings, without deletion');
   }else{
    async function open(v){await page.locator(`[data-vehicle-more="${v}"]:visible`).click();await page.getByRole('menuitem',{name:'刪除車輛'}).click();await page.waitForFunction(()=>document.querySelector('#vehicle-delete-recheck1471:not([hidden]),#vehicle-delete-confirm1471:not([hidden])'));}
    await open(2);assert.match(await page.locator('#vehicle-delete-body1471').textContent(),/8 筆過往關聯紀錄/);
    for(const width of [1366,1024,736,390,320]){
     await page.setViewportSize({width,height:844});await page.evaluate(()=>document.fonts.ready);
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
     assert(await page.evaluate(()=>{const d=document.querySelector('#vehicle-delete1471'),r=d.getBoundingClientRect(),b=d.querySelector('footer').getBoundingClientRect(),body=d.querySelector('#vehicle-delete-body1471');return r.left>=0&&r.right<=innerWidth+1&&b.bottom<=innerHeight+1&&body.scrollWidth<=body.clientWidth+1;}));
     if([1366,390].includes(width))await page.screenshot({path:path.join(out,'confirm-'+width+'.png')});
    }
    await page.keyboard.press('Escape');assert.equal(await page.locator('#vehicle-delete1471').count(),0);assert.equal(await page.evaluate(()=>attendanceFixture1421.state.calls.filter(x=>x.rpc==='dashboard_delete_vehicle').length),0);ok('confirmation fits 320–1366 px; Escape cancels without mutation');
    await page.setViewportSize({width:390,height:844});const mobile=page.locator('[data-vehicle-more="1"]:visible');assert(await mobile.evaluate(e=>e.closest('.sticky')!==null));await open(1);
    assert.match(await page.locator('#vehicle-delete-title1471').textContent(),/暫時無法/);assert.equal(await page.locator('#vehicle-delete-confirm1471').isVisible(),false);
    const templateLink=await page.getByRole('link',{name:/開啟範本/}).getAttribute('href'),dateLink=await page.getByRole('link',{name:/查看出勤/}).first().getAttribute('href');
    await page.screenshot({path:path.join(out,'blocked-mobile.png')});await page.locator('#vehicle-resolve-binding1471').click();assert.match(await page.locator('#modal-title').textContent(),/TEST-001/);await page.locator('#vehicle-return-delete1471').click();await page.waitForSelector('#vehicle-delete-recheck1471:not([hidden])');await page.locator('#vehicle-delete-close1471').click();ok('pinned mobile menu exposes blockers and existing binding workflow');
    await page.setViewportSize({width:1366,height:900});await page.locator('[data-v="2"]').first().click();await page.locator('#vlabel').fill('未儲存修改');await page.locator('#vehicle-editor-delete1471').click();assert.equal(await page.locator('#vehicle-delete1471').count(),0);assert.equal(await page.locator('#vlabel').inputValue(),'未儲存修改');discard=true;await page.locator('#vehicle-editor-delete1471').click();await page.waitForSelector('#vehicle-delete-confirm1471:not([hidden])');assert.match(await page.locator('.vehicle-identity1471').textContent(),/保留歷史/);await page.keyboard.press('Escape');ok('edit entry requires explicit discard and checks the saved vehicle identity');
    await open(3);await page.evaluate(()=>attendanceFixture1421.state.deleteFailure=true);await page.locator('#vehicle-delete-confirm1471').click();await page.waitForFunction(()=>document.querySelector('#vehicle-delete-error1471').textContent.includes('已變更'));assert(await page.locator('#vehicle-delete-confirm1471').isDisabled());assert.equal(await page.locator('#vehicle-delete1471').count(),1);
    await page.evaluate(()=>attendanceFixture1421.state.deleteFailure=false);await page.locator('#vehicle-delete-recheck1471').click();await page.waitForFunction(()=>!document.querySelector('#vehicle-delete-confirm1471').disabled);await page.keyboard.press('Escape');ok('stale write keeps context and requires a new usage check');
    await page.locator('#filter').fill('TEST-003');await open(3);await page.evaluate(()=>{attendanceFixture1421.state.deleteHold=new Promise(r=>window.releaseDelete1471=r);});await page.locator('#vehicle-delete-confirm1471').click();await page.keyboard.press('Escape');assert.equal(await page.locator('#vehicle-delete1471').count(),1);assert(await page.locator('#vehicle-delete-confirm1471').isDisabled());await page.evaluate(()=>{releaseDelete1471();attendanceFixture1421.state.deleteHold=null;});await page.waitForSelector('#vehicle-delete1471',{state:'detached'});assert.equal(await page.locator('#filter').inputValue(),'TEST-003');assert.equal(await page.locator('[data-v="3"]').count(),0);assert.match(await page.locator('#message').textContent(),/已刪除/);await page.locator('#filter').fill('');assert.equal(await page.locator('#stats strong').nth(2).textContent(),'1');ok('successful deletion updates list/counts, retains search and prevents duplicate confirmation');
    await page.evaluate(async()=>{attendanceFixture1421.state.missingColumns=true;try{await reloadVehicles();window.companyFailed1471=false;}catch{window.companyFailed1471=true;}});assert(await page.evaluate(()=>companyFailed1471));
    await page.evaluate(async()=>{window.REVIEW_VEHICLE_DELETION_COMPAT=true;await reloadVehicles();});assert.equal(await page.locator('[data-vehicle-more]').count(),0);ok('old schema fallback is confined to reviewer configuration and hides deletion');
    await page.goto('http://huoyitong.test/'+dateLink);await page.waitForSelector('.attendance-matrix');assert.equal(await page.locator('#service-date').inputValue(),'2026-10-25');assert.equal(await page.locator('#filter').inputValue(),'測試司機甲');
    await page.goto('http://huoyitong.test/'+templateLink);await page.waitForSelector('#plan-panel.show');assert.equal(await page.locator('#template-driver').inputValue(),'driver-two');await page.locator('#plan-x').click();ok('blocker links load the matching date/driver or selected scheduling template');
   }
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();
 }console.log('RESULT: '+checks+' vehicle deletion browser checks passed');}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
