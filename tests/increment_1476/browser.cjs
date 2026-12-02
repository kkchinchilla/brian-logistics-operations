// Actual built UI with synthetic data. No company requests.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),backend=require('./backend.cjs');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'_screenshots');fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});let checks=0;
 const ok=s=>{checks++;console.log('PASS:',s);};
 try{for(const actor of ['owner','supervisor','driver-one']){
  const context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'Asia/Taipei'}),page=await context.newPage(),errors=[],external=[];
  let discard=false;page.on('dialog',d=>discard?d.accept():d.dismiss());page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-10-25T04:00:00Z'));
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.hostname!=='huoyitong.test'){external.push(u.href);return route.abort();}
   const file=path.join(root,'dist',decodeURIComponent(u.pathname));if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
   return route.fulfill({body:file.endsWith('/js/config.js')?backend(actor):fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('http://huoyitong.test/ui-attendance.html');await page.waitForSelector(actor==='driver-one'?'.driver-card':'.attendance-matrix');
  if(actor!=='owner'){
   assert.equal(await page.locator('#adjust-slots:visible').count(),0);await page.evaluate(()=>AttendanceBoardSettings1469.open('2026-10-25'));assert.equal(await page.locator('#board-settings1469').count(),0);
   if(actor==='supervisor'){
    await page.evaluate(async()=>{attendanceFixture1421.state.driverOrder.reverse();await fetchBoard();});assert.equal(await page.locator('.attendance-matrix tbody tr > td.sticky').first().textContent(),'測試司機 15');
   }
   ok(actor+': no ordering controls; supervisor displays the saved shared order');
  }else{
   const assignment=()=>page.locator('[data-run="1"]').first().evaluate(e=>({driver:e.closest('tr').querySelector('td').textContent,route:e.textContent}));
   const before=await assignment(),rowOrder=()=>page.locator('.board-driver-row1476').evaluateAll(rows=>rows.map(x=>x.dataset.driver));
   await page.locator('#filter').fill('測試司機甲');await page.locator('#adjust-slots').click();await page.locator('#board-tab-drivers').click();
   assert.equal((await rowOrder()).length,15);assert.match(await page.locator('[data-driver="retained-driver"]').textContent(),/已停用/);
   for(const width of [1366,1024,736,390,320]){
    await page.setViewportSize({width,height:844});await page.evaluate(()=>document.fonts.ready);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert(await page.evaluate(()=>{const d=document.querySelector('#board-settings1469'),r=d.getBoundingClientRect(),f=d.querySelector('.board-settings-footer').getBoundingClientRect(),b=d.querySelector('.board-settings-body');return r.left>=0&&r.right<=innerWidth+1&&f.bottom<=innerHeight+1&&b.scrollWidth<=b.clientWidth+1;}));
    if([1366,390].includes(width))await page.screenshot({path:path.join(out,'driver-order-'+width+'.png')});
   }
   ok('full roster ordering ignores board search; inactive drivers are labelled; 320–1366 px layout and fixed footer fit');
   await page.locator('[data-driver="driver-two"] [data-board-action="driver-up"]').click();assert.equal((await rowOrder())[0],'driver-two');
   await page.locator('#board-tab-daily').click();assert.equal(await page.locator('#board-tab-drivers').getAttribute('aria-selected'),'true'); // decline discard
   await page.keyboard.press('Escape');assert(await page.locator('#board-settings1469').isVisible());
   discard=true;await page.locator('#board-tab-daily').click();await page.locator('#board-tab-drivers').click();assert.equal((await rowOrder())[0],'driver-one');
   discard=false;await page.locator('[data-driver="driver-two"] .board-drag').press('ArrowUp');assert.equal((await rowOrder())[0],'driver-two');
   await page.locator('[data-board-action="review"]').click();assert.match(await page.locator('.board-settings-scope').textContent(),/已結案日期保留原順序/);assert.equal(await page.locator('.board-driver-list1476.is-preview [data-driver]').first().getAttribute('data-driver'),'driver-two');
   await page.evaluate(()=>attendanceFixture1421.state.orderFailure=true);await page.locator('[data-board-action="save"]').click();await page.waitForSelector('#board-settings-error:not([hidden])');assert.match(await page.locator('#board-settings-error').textContent(),/已變更/);assert.equal((await rowOrder())[0],'driver-two');
   await page.evaluate(()=>{attendanceFixture1421.state.orderFailure=false;attendanceFixture1421.state.orderHold=new Promise(r=>window.releaseOrder=r);});
   await page.locator('[data-board-action="save"]').click();await page.keyboard.press('Escape');assert(await page.locator('#board-settings1469').isVisible());assert(await page.locator('#board-settings-save').isDisabled());
   await page.evaluate(()=>{releaseOrder();attendanceFixture1421.state.orderHold=null;});await page.waitForSelector('#board-settings1469',{state:'detached'});
   assert.equal(await page.locator('#filter').inputValue(),'測試司機甲');assert.deepEqual(await assignment(),before);
   await page.locator('#filter').fill('');assert.equal(await page.locator('.attendance-matrix tbody tr > td.sticky').first().textContent(),'測試司機乙');
   ok('keyboard/move buttons, review, discard, stale-save and busy guards preserve drafts; successful save retains search and driver-assignment identity');
   await page.locator('#adjust-slots').click();await page.locator('#board-tab-drivers').click();assert.equal((await rowOrder())[0],'driver-two');
   await page.setViewportSize({width:1366,height:900});await page.locator('[data-driver="driver-one"] .board-drag').dragTo(page.locator('[data-driver="driver-two"]'));assert.equal((await rowOrder())[0],'driver-one');
   discard=true;await page.keyboard.press('Escape');await page.waitForSelector('#board-settings1469',{state:'detached'});assert.equal(await page.locator('.attendance-matrix tbody tr > td.sticky').first().textContent(),'測試司機乙');
   ok('saved order reloads; dragging works; cancelling does not change board rows');
   await page.evaluate(async()=>{attendanceFixture1421.state.closed=true;await fetchBoard();});assert.equal(await page.locator('.attendance-matrix tbody tr > td.sticky').first().textContent(),'測試司機甲');
   await page.locator('#adjust-slots').click();await page.locator('#board-tab-drivers').click();assert.equal((await rowOrder())[0],'driver-two');assert.equal(await page.locator('#board-settings-save').isDisabled(),false);
   await page.locator('[data-driver="driver-one"] [data-board-action="driver-up"]').click();await page.locator('[data-driver="retained-driver"] [data-board-action="driver-up"]').click();await page.locator('[data-board-action="review"]').click();await page.locator('[data-board-action="save"]').click();await page.waitForSelector('#board-settings1469',{state:'detached'});assert.equal(await page.locator('.attendance-matrix tbody tr > td.sticky').first().textContent(),'測試司機甲');
   await page.evaluate(async()=>{attendanceFixture1421.state.closed=false;boardDate='2026-10-27';await fetchBoard();});assert(!(await page.locator('.attendance-matrix tbody').textContent()).includes('測試停用司機'));
   ok('shared settings remain editable while viewing a closed date; closed order and inactive-driver visibility are preserved');
   await page.locator('#adjust-slots').click();await page.locator('#board-tab-shared').press('ArrowRight');assert.equal(await page.locator('#board-tab-daily').getAttribute('aria-selected'),'true');await page.locator('#board-tab-daily').press('ArrowRight');assert.equal(await page.locator('#board-tab-drivers').getAttribute('aria-selected'),'true');await page.locator('#board-tab-drivers').press('ArrowRight');assert.equal(await page.locator('#board-tab-shared').getAttribute('aria-selected'),'true');await page.keyboard.press('Escape');
   await page.evaluate(()=>attendanceFixture1421.state.oldOrderSchema=true);await page.locator('#adjust-slots').click();assert.equal(await page.locator('#board-tab-drivers').count(),0);await page.keyboard.press('Escape');
   ok('keyboard tab cycling covers all three settings; older isolated fixtures retain existing settings without unavailable controls');
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();
 }
 console.log('RESULT: '+checks+' driver-order UI checks passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
