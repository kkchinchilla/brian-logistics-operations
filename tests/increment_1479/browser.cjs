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
   for(const layout of ['current','legacy']){
    await page.evaluate(layout=>layout==='legacy'?paintLegacyBoard():paintBoard(),layout);
   for(const width of [1366,390]){
    await page.setViewportSize({width,height:900});
    const colors=await page.evaluate(()=>{
     const sample=document.createElement('span');sample.style.color='var(--yellow)';document.body.append(sample);const yellow=getComputedStyle(sample).color;sample.remove();
     return {yellow,names:[...document.querySelectorAll('.attendance-matrix tbody td.sticky')].map(el=>({name:el.textContent,color:getComputedStyle(el).color}))};
    });
    assert.equal(colors.names.find(x=>x.name==='測試主管').color,colors.yellow);assert(colors.names.filter(x=>x.name!=='測試主管').every(x=>x.color!==colors.yellow));
    if(actor==='owner'&&layout==='current')await page.screenshot({path:path.join(out,'supervisor-names-'+width+'.png')});
   }
   }
   await page.evaluate(()=>paintBoard());
   await page.setViewportSize({width:1366,height:900});
   await page.locator('#new-run').click();const options=await page.locator('#plan-driver option').evaluateAll(xs=>xs.map(x=>x.value));assert(options.includes('supervisor'));assert(!options.includes('owner'));assert(!options.includes('inactive-supervisor'));await page.locator('#modal-cancel').click();
   await page.locator('#template-open').click();await page.waitForFunction(()=>plan143.open&&!plan143.busy);await page.locator('#template-driver').selectOption('supervisor');await page.waitForFunction(()=>plan143.driver==='supervisor'&&!plan143.busy);
   await page.locator('[data-plan-action="save"]').click();await page.waitForFunction(()=>attendanceFixture1421.state.calls.some(c=>c.rpc==='dashboard_save_day_template'&&c.args.p_driver_id==='supervisor'));
   await page.waitForFunction(()=>!plan143.busy&&plan143.saved?.rows.length===0);assert.match(await page.locator('#plan-error').textContent(),/已儲存/);await page.locator('#plan-x').click();
   if(actor==='supervisor'){assert.equal(await page.locator('[data-account-nav]:visible').count(),0);assert.equal(await page.locator('a[href="ui-monthly.html"]:visible').count(),0);}
   ok(actor+': supervisor names are yellow in both attendance layouts at desktop/mobile widths; assignment/template eligibility and permissions are unchanged');
  }
  if(actor==='owner'){
   await page.goto('http://huoyitong.test/ui-accounts.html');await page.waitForSelector('.accounts-table');
   assert.equal(await page.locator('.accounts-table th').filter({hasText:'計費'}).count(),1);
   await page.locator('#account-add').click();assert.equal(await page.locator('#account-payroll-enabled').inputValue(),'true');assert.equal(await page.locator('#account-payroll-date').count(),0);await page.locator('#modal-cancel').click();
   await page.locator('[data-account-action="edit"][data-id="supervisor"]').click();assert.equal(await page.locator('#account-payroll-enabled').inputValue(),'false');
   await page.locator('#account-payroll-enabled').selectOption('true');
   for(const width of [1366,800,390,320]){
    await page.setViewportSize({width,height:900});await page.evaluate(()=>document.fonts.ready);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.locator('#modal-save').scrollIntoViewIfNeeded();assert(await page.locator('#modal-save').isVisible());
    if([1366,390].includes(width))await page.screenshot({path:path.join(out,'billing-editor-'+width+'.png')});
   }
   await page.evaluate(()=>attendanceFixture1421.state.billingFailure=true);await page.locator('#modal-save').click();await page.waitForFunction(()=>document.querySelector('#modal-error').textContent.includes('已變更'));assert.equal(await page.locator('#account-payroll-enabled').inputValue(),'true');assert.equal(await page.locator('#account-payroll-date').count(),0);
   await page.evaluate(()=>attendanceFixture1421.state.billingFailure=false);await page.locator('#modal-save').click();await page.waitForSelector('#modal.open',{state:'hidden'});
   const row=page.locator('tr').filter({has:page.locator('[data-account-action="edit"][data-id="supervisor"]')});assert.equal(await row.locator('[data-label="計費"]').textContent(),'是');const saved=await page.evaluate(()=>attendanceFixture1421.state.calls.filter(c=>c.function==='account-admin'&&c.body.action==='edit').at(-1).body);assert.equal(saved.payroll_enabled,true);assert(!Object.hasOwn(saved,'payroll_effective_from'));
   await page.locator('#account-refresh').click();await page.locator('[data-account-action="edit"][data-id="supervisor"]').click();assert.equal(await page.locator('#account-payroll-enabled').inputValue(),'true');assert.equal(await page.locator('.account-billing-history,#account-payroll-date').count(),0);
   await page.locator('#modal-cancel').click();
   ok('simplified account billing defaults, current-day save/reload, stale-error recovery and 320–1366 px dialog layout work');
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
