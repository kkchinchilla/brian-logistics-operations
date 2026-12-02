// Real built pages, synthetic backend, all external requests blocked.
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
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.hostname!=='huoyitong.test'){external.push(u.href);return route.abort();}
   const file=path.join(root,'dist',decodeURIComponent(u.pathname));if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
   return route.fulfill({status:200,body:file.endsWith('/js/config.js')?backend(actor):fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('http://huoyitong.test/ui-routes.html');
  if(actor==='driver-one'){
   await page.waitForFunction(()=>document.body.textContent.includes('沒有路線管理權限'));assert.equal(await page.locator('#delete-route1473').isVisible(),false);ok('driver cannot manage or delete routes');
  }else{
   await page.waitForSelector('#routes-body tr[data-id="1"]');assert.equal(await page.locator('#routes-body tr[data-id="4"]').count(),0);
   await page.locator('#routes-body tr[data-id="1"]').click();
   if(actor==='supervisor'){
    assert.equal(await page.locator('#delete-route1473').isVisible(),false);await page.locator('#f-name').fill('主管可編輯');await page.locator('#save-form').click();await page.waitForSelector('#drawer.open',{state:'hidden'});assert.match(await page.locator('#routes-body').textContent(),/主管可編輯/);ok('supervisor keeps route editing without a deletion control');
   }else{
    await page.locator('#delete-route1473').click();await page.waitForSelector('#route-delete-confirm1473:not([hidden])');
    assert.match(await page.locator('#route-delete-body1473').textContent(),/8 筆趟次/);assert.match(await page.locator('#route-delete-body1473').textContent(),/2 份單日範本/);
    for(const width of [1366,1024,736,390,320]){
     await page.setViewportSize({width,height:844});await page.evaluate(()=>document.fonts.ready);
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
     assert(await page.evaluate(()=>{const d=document.querySelector('#route-delete1473'),r=d.getBoundingClientRect(),f=d.querySelector('footer').getBoundingClientRect(),b=d.querySelector('#route-delete-body1473');return r.left>=0&&r.right<=innerWidth+1&&f.bottom<=innerHeight+1&&b.scrollWidth<=b.clientWidth+1;}));
     if([1366,390].includes(width))await page.screenshot({path:path.join(out,'confirmation-'+width+'.png')});
    }
    await page.keyboard.press('Escape');assert.equal(await page.locator('#route-delete1473').count(),0);assert.equal(await page.evaluate(()=>attendanceFixture1421.state.calls.filter(x=>x.rpc==='dashboard_delete_route').length),0);ok('used-route confirmation explains retained trips/templates; fits 320–1366 px; cancel is read-only');
    await page.setViewportSize({width:1366,height:900});await page.locator('#add-route').click();assert.equal(await page.locator('#delete-route1473').isVisible(),false);await page.locator('#cancel-form').click();
    await page.locator('#routes-body tr[data-id="2"]').click();await page.locator('#f-name').fill('尚未儲存的名稱');await page.locator('#delete-route1473').click();assert.equal(await page.locator('#route-delete1473').count(),0);assert.equal(await page.locator('#f-name').inputValue(),'尚未儲存的名稱');discard=true;await page.locator('#delete-route1473').click();await page.waitForSelector('#route-delete-confirm1473:not([hidden])');assert.match(await page.locator('.route-delete-identity1473').textContent(),/測試未使用路線/);await page.keyboard.press('Escape');ok('new route has no delete action; unsaved edits require explicit discard');
    async function open(id){await page.locator('#routes-body tr[data-id="'+id+'"]').click();await page.locator('#delete-route1473').click();await page.waitForSelector('#route-delete-confirm1473:not([hidden])');}
    await open(3);await page.evaluate(()=>attendanceFixture1421.state.deleteFailure=true);await page.locator('#route-delete-confirm1473').click();await page.waitForFunction(()=>document.querySelector('#route-delete-error1473').textContent.includes('已變更'));assert(await page.locator('#route-delete-confirm1473').isDisabled());
    await page.evaluate(()=>attendanceFixture1421.state.deleteFailure=false);await page.locator('#route-delete-recheck1473').click();await page.waitForFunction(()=>!document.querySelector('#route-delete-confirm1473').disabled);await page.keyboard.press('Escape');ok('inactive routes are deletable; stale saves keep context and require recheck');
    await page.locator('#route-search').fill('既有');await open(1);await page.evaluate(()=>{attendanceFixture1421.state.deleteHold=new Promise(r=>window.releaseRouteDelete=r);});await page.locator('#route-delete-confirm1473').click();await page.keyboard.press('Escape');assert.equal(await page.locator('#route-delete1473').count(),1);assert(await page.locator('#route-delete-confirm1473').isDisabled());await page.evaluate(()=>{releaseRouteDelete();attendanceFixture1421.state.deleteHold=null;});await page.waitForSelector('#route-delete1473',{state:'detached'});
    assert.equal(await page.locator('#route-search').inputValue(),'既有');assert.equal(await page.locator('#routes-body tr[data-id="1"]').count(),0);assert.equal(await page.locator('#stat-routes').textContent(),'1');assert.match(await page.locator('#toast').textContent(),/已刪除/);ok('successful deletion removes the route, updates counts, retains search and prevents double save');
   }
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();
 }
 for(const reviewer of [false,true]){
  const context=await browser.newContext(),page=await context.newPage();
  await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.hostname!=='huoyitong.test')return route.abort();const file=path.join(root,'dist',u.pathname);return route.fulfill({body:file.endsWith('/js/config.js')?backend('owner')+'\n attendanceFixture1421.state.missingColumns=true;'+(reviewer?'const REVIEW_ROUTE_DELETION_COMPAT=true;':''):fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});});
  await page.goto('http://huoyitong.test/ui-routes.html');
  if(reviewer){await page.locator('#routes-body tr[data-id="1"]').click();assert.equal(await page.locator('#delete-route1473').isVisible(),false);}
  else{await page.waitForSelector('#connection-recovery');assert.equal(await page.locator('#delete-route1473').isVisible(),false);}
  await context.close();
 }
 ok('missing-schema fallback is reviewer-only and never exposes an unusable delete action');
 console.log('RESULT: '+checks+' route deletion browser checks passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
