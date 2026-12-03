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
   // Shared-template UI was retired in 1.4.78; retain this increment's route-filter checks.

  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();
 }
 console.log('RESULT: '+checks+' attendance route-filter browser checks passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
