// Built pages, fictional backend, and blocked external network.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),backend=require('./backend.cjs');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'_screenshots');fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});let checks=0;const ok=s=>{checks++;console.log('PASS:',s);};
 try{for(const actor of ['owner','supervisor','driver-one']){
  const context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'Asia/Taipei'}),page=await context.newPage(),errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));await page.clock.setFixedTime(new Date('2026-12-03T04:00:00Z'));
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.hostname!=='huoyitong.test'){external.push(u.href);return route.abort();}
   const file=path.join(root,'dist',decodeURIComponent(u.pathname));if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
   return route.fulfill({body:file.endsWith('/js/config.js')?backend(actor):fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('http://huoyitong.test/ui-attendance.html?date=2026-10-25');
  await page.waitForSelector(actor==='driver-one'?'#driver-content':'.attendance-matrix');
  if(actor==='driver-one'){
   assert.equal(await page.locator('#new-run,#template-open,#account-payroll-enabled').count(),0);assert.equal(await page.locator('.attendance-matrix').count(),0);
   ok('driver keeps the existing read-only own-run dashboard');
  }else{
   const names=await page.locator('.attendance-matrix tbody td.sticky').allTextContents();assert(names.some(n=>n.includes('測試主管')));assert(!names.some(n=>/測試管理員|停用主管/.test(n)));
   await page.locator('#new-run').click();const options=await page.locator('#plan-driver option').evaluateAll(xs=>xs.map(x=>x.value));assert(options.includes('supervisor'));assert(!options.includes('owner'));assert(!options.includes('inactive-supervisor'));await page.locator('#modal-cancel').click();
   await page.locator('#template-open').click();await page.waitForFunction(()=>plan143.open&&!plan143.busy);await page.locator('#template-driver').selectOption('supervisor');await page.waitForFunction(()=>plan143.driver==='supervisor'&&!plan143.busy);
   await page.locator('[data-plan-action="save"]').click();await page.waitForFunction(()=>attendanceFixture1421.state.calls.some(c=>c.rpc==='dashboard_save_day_template'&&c.args.p_driver_id==='supervisor'));
   await page.waitForFunction(()=>!plan143.busy&&plan143.saved?.rows.length===0);assert.match(await page.locator('#plan-error').textContent(),/已儲存/);await page.locator('#plan-x').click();
   if(actor==='supervisor'){assert.equal(await page.locator('[data-account-nav]:visible').count(),0);assert.equal(await page.locator('a[href="ui-monthly.html"]:visible').count(),0);}
   ok(actor+': supervisor appears in attendance and assignment/template selectors; Brian/inactive accounts are excluded; management permissions are unchanged');
  }
  if(actor==='owner'){
   await page.goto('http://huoyitong.test/ui-accounts.html');await page.waitForSelector('.accounts-table');
   assert.equal(await page.locator('.accounts-table th').filter({hasText:'計費'}).count(),1);
   await page.locator('#account-add').click();assert.equal(await page.locator('#account-payroll-enabled').inputValue(),'true');assert.equal(await page.locator('#account-payroll-date').inputValue(),'2026-12-03');await page.locator('#modal-cancel').click();
   await page.locator('[data-account-action="edit"][data-id="supervisor"]').click();assert.equal(await page.locator('#account-payroll-enabled').inputValue(),'false');
   await page.locator('#account-payroll-enabled').selectOption('true');await page.locator('#account-payroll-date').fill('2026-12-15');
   for(const width of [1366,800,390,320]){
    await page.setViewportSize({width,height:900});await page.evaluate(()=>document.fonts.ready);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.locator('#modal-save').scrollIntoViewIfNeeded();assert(await page.locator('#modal-save').isVisible());
    if([1366,390].includes(width))await page.screenshot({path:path.join(out,'billing-editor-'+width+'.png')});
   }
   await page.evaluate(()=>attendanceFixture1421.state.billingFailure=true);await page.locator('#modal-save').click();await page.waitForFunction(()=>document.querySelector('#modal-error').textContent.includes('已變更'));assert.equal(await page.locator('#account-payroll-date').inputValue(),'2026-12-15');
   await page.evaluate(()=>attendanceFixture1421.state.billingFailure=false);await page.locator('#modal-save').click();await page.waitForSelector('#modal.open',{state:'hidden'});
   const row=page.locator('tr').filter({has:page.locator('[data-account-action="edit"][data-id="supervisor"]')});assert.match(await row.locator('[data-label="計費"]').textContent(),/否.*2026-12-15 起：是/);
   await page.locator('#account-refresh').click();await page.locator('[data-account-action="edit"][data-id="supervisor"]').click();assert.equal(await page.locator('#account-payroll-enabled').inputValue(),'false');assert.match(await page.locator('.account-billing-history').textContent(),/2026-12-15 起：是/);
   await page.locator('#modal-cancel').click();
   ok('account billing defaults, effective-date save/reload, future status, stale-error recovery and 320–1366 px dialog layout work');
   await page.goto('http://huoyitong.test/ui-monthly.html');await page.waitForSelector('#monthly-body table');
   const unpaidRow=page.locator('tr').filter({has:page.locator('[data-person="supervisor"]')});assert.match(await unpaidRow.textContent(),/測試主管/);assert.equal(await unpaidRow.locator('td').nth(1).textContent(),'1');assert.equal(await unpaidRow.locator('td').last().textContent(),'0');
   for(const width of [1366,390,320]){await page.setViewportSize({width,height:900});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
   await page.locator('[data-person="supervisor"]').click();assert.match(await page.locator('#monthly-detail').textContent(),/本月計費：否/);await page.locator('#detail-daily').click();assert.match(await page.locator('#detail-daily-panel').textContent(),/主管不計費測試/);
   await page.screenshot({path:path.join(out,'unpaid-attendance-mobile.png')});ok('unpaid supervisor retains the run count and daily record while monthly salary is zero, including mobile detail');
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();
 }
 console.log('RESULT: '+checks+' supervisor/account-billing browser checks passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
