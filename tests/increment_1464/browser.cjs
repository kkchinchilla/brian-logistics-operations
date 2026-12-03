/* Actual app assets with fictional responses only; no connection to either backend. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'_screenshots');fs.mkdirSync(out,{recursive:true});
const fixture=fs.readFileSync(path.join(root,'tests/increment_1421/fixture.js'),'utf8').replaceAll('2026-10-25','2026-10-30');
function backend(actor){return fixture+`
 const f=attendanceFixture1421;f.state.actor=${JSON.stringify(actor)};
 f.tables.profiles.push({id:'owner',display_name:'展示管理員',role:'dispatcher',active:true,is_admin:true},{id:'admin-two',display_name:'第二位管理員',role:'dispatcher',active:true,is_admin:true});
 f.tables.delivery_regions=[{id:1,name:'北區'}];f.tables.delivery_temperature_zones=[{name:'常溫'},{name:'冷藏'}];
 f.tables.delivery_region_zone_rates=[];f.tables.duty_assignment_rates=[];
 for(const r of f.tables.routes)r.delivery_region_id=1;
 f.db.auth.getSession=async()=>({data:{session:{user:{id:f.state.actor}}}});
 const originalRPC=f.db.rpc;
 f.db.rpc=async(name,args)=>{
  if(name==='dashboard_get_capabilities')return {data:{increment:'1.4.6',can_manage_finance:['owner','admin-two'].includes(f.state.actor)}};
  if(name==='dashboard_get_calculated_payroll'){
   f.state.calls.push({rpc:name,args});
   const finalized={version:147,month:args.p_month,deliveries:[],standby:[],special_work:[],attendance_records:[],original_runs:[],dates:[]};
   const summaries=f.tables.profiles.filter(p=>p.role==='driver').map(p=>({driverId:p.id,name:p.display_name,count:0,standbyCount:0,followAlongCount:0,learningCount:0,rentalCount:0,unknownRentalCount:0,variable:0,rentalDeduction:0,adjustment:0,standbyPay:0,followAlongPay:0,learningPay:0,basicSubtotal:0,salary:0,issues:[],knownItemsReady:true,salaryReady:true}));
   return {data:{version:1491,month:args.p_month,finalized,route_rates:[],supplements:[],adjustments:[],expenses:[],calculation:{version:1431,engine:'database',month:args.p_month.slice(0,7),summaries,lines:[],issues:[],expenses:[],dates:[]}}};
  }
  return originalRPC(name,args);
 };
 f.db.functions={invoke:async()=>({data:{actor_id:f.state.actor,users:f.tables.profiles.map(p=>({...p,is_owner:p.id==='owner',is_admin:['owner','admin-two'].includes(p.id),phone:'886900000001',phone_confirmed:true}))}})};
 const db=f.db;
`}
const cases=[['driver-one','attendance'],['supervisor','attendance'],['supervisor','routes'],['supervisor','vehicles'],...['attendance','routes','vehicles','monthly','accounts'].flatMap(p=>[['owner',p],['admin-two',p]])];
const ready={attendance:'#driver-content .driver-card,#attendance-table table',routes:'#routes-body tr',vehicles:'#fleet-table table',monthly:'#monthly-body table',accounts:'#account-list table'};
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'};
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});let checks=0;
 try{
  for(const prefix of ['', 'reviewer/'])for(const [actor,dashboard]of cases){
   const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Taipei'}),page=await context.newPage(),errors=[],external=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.clock.setFixedTime(new Date('2026-10-30T04:00:00Z'));
   await context.route('**/*',async route=>{
    const url=new URL(route.request().url());if(url.hostname!=='huoyitong.test'){external.push(url.href);return route.abort();}
    const rel=decodeURIComponent(url.pathname).replace(/^\//,''),file=path.join(root,'dist',rel);
    if(!file.startsWith(path.join(root,'dist')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'Not found'});
    let body=fs.readFileSync(file);
    if(rel.endsWith('js/config.js'))body=Buffer.from(backend(actor));
    await route.fulfill({status:200,body,contentType:mime[path.extname(file)]||'application/octet-stream'});
   });
   await page.goto('http://huoyitong.test/'+prefix+'ui-'+dashboard+'.html');
   await page.waitForSelector(ready[dashboard]);
   await page.evaluate(async()=>{
    await Promise.all([document.fonts.load('600 20px Inter','2026'),document.fonts.load('500 20px "Noto Sans TC"','貨易通年月日')]);
    await document.fonts.ready;
   });
   assert.equal(errors.length,0,errors.join(';'));assert.equal(external.length,0,'Fixture must never contact external services');
   assert.equal(await page.locator('.reviewer-notice').count(),prefix?1:0);
   assert(await page.evaluate(()=>document.fonts.check('600 20px Inter','2026')&&document.fonts.check('500 20px "Noto Sans TC"','貨易通年月日')),'Bundled fonts load');
   for(const width of [320,390,800,801,844,1024,1366]){
    await page.setViewportSize({width,height:width===844?390:900});
    await page.evaluate(()=>{document.scrollingElement.scrollTop=0;document.querySelector('.workspace')?.scrollTo(0,0);});
    await page.evaluate(()=>document.fonts.ready);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${prefix}${actor}/${dashboard} ${width}: no page overflow`);
    const style=await page.evaluate(()=>({font:getComputedStyle(document.body).fontFamily,links:[...document.querySelectorAll('.dashboard-footer .privacy-links a')].every(e=>getComputedStyle(e).textDecorationLine==='none')}));
    assert(style.font.startsWith('Inter'));assert(style.font.includes('Noto Sans TC'));assert(style.links);
    if(dashboard==='attendance'||dashboard==='monthly'){
     const layout=await page.evaluate(()=>{
      const label=document.querySelector('.compact-date-label'),input=document.querySelector('.compact-date-native'),nav=document.querySelector('.compact-date-navigation');
      const l=label.getBoundingClientRect(),r=nav.getBoundingClientRect(),buttons=[...nav.querySelectorAll('button')].map(b=>b.getBoundingClientRect());
      return {size:getComputedStyle(label).fontSize,color:getComputedStyle(label).color,line:getComputedStyle(label).lineHeight,touch:buttons.every(b=>b.width>=32&&b.height>=32),inside:l.left>=r.left&&l.right<=r.right,sameRow:buttons.every(b=>b.top<l.bottom&&b.bottom>l.top),picker:input.getBoundingClientRect().width>0,center:Math.abs((l.left+l.right-r.left-r.right)/2)<1,height:r.height,flanked:buttons[0].right<=l.left&&buttons[1].left>=l.right};
     });
     assert.deepEqual([layout.size,layout.color,layout.line],['16px','rgb(255, 255, 255)','19.2px']);
     assert(layout.touch&&layout.inside&&layout.sameRow&&layout.picker&&layout.center&&layout.flanked&&layout.height===33,JSON.stringify(layout));
     const header=await page.evaluate(()=>{
      const nav=document.querySelector('.compact-date-navigation'),account=document.querySelector('#account-name');
      const actions=document.querySelector('.desktop-date-actions'),n=nav.getBoundingClientRect(),a=account.getBoundingClientRect();
      const buttons=actions?[...actions.querySelectorAll('button')].map(e=>e.getBoundingClientRect()):[];
      return {desktop:!!actions,dateInHeader:nav.parentElement.id==='head-actions',nameVisible:!!a.height,
       sameRow:Math.abs((a.top+a.bottom-n.top-n.bottom)/2)<1,nameRight:a.left>=n.right,
       buttonsBelow:buttons.length>0&&buttons.every(b=>b.top>=Math.max(n.bottom,a.bottom)),
       buttonsAligned:buttons.length>0&&Math.abs(buttons[0].left-n.left)<1&&buttons.every(b=>Math.abs(b.top-buttons[0].top)<1),
       mobileDriver:!document.querySelector('.driver-toolbar')||nav.parentElement.classList.contains('driver-toolbar')};
     });
     if(width>800)assert(header.desktop&&header.dateInHeader&&header.nameVisible&&header.sameRow&&header.nameRight&&header.buttonsBelow&&header.buttonsAligned,`${actor}/${dashboard} ${width}: ${JSON.stringify(header)}`);
     else assert(!header.desktop&&header.mobileDriver,`${actor}/${dashboard}: original mobile placement`);
    }
    if(actor==='driver-one')assert.equal(await page.locator('.mobilebar:visible,#new-run,#close').count(),0);
    if(dashboard==='routes')assert.equal(await page.locator('.compact-date-native').count(),0,'No new date navigator on routes');
    if(dashboard==='routes'&&width<=800)await page.waitForFunction(()=>getComputedStyle(document.querySelector('#drawer')).visibility==='hidden');
    if(width===390||width===1366||((dashboard==='attendance'||dashboard==='monthly')&&[801,1024].includes(width)))await page.screenshot({path:path.join(out,`${prefix?'reviewer':'company'}-${actor}-${dashboard}-${width}.png`),fullPage:true,animations:'disabled'});
    await page.locator('.dashboard-footer').scrollIntoViewIfNeeded();
    // Desktop routes still use an inner workspace. Scroll both possible owners
    // to prove the footer clears the fixed mobile navigation.
    await page.evaluate(()=>{document.scrollingElement.scrollTop=document.scrollingElement.scrollHeight;const workspace=document.querySelector('.workspace');if(workspace)workspace.scrollTop=workspace.scrollHeight;});
    const footerPosition=await page.evaluate(()=>{
     const footer=document.querySelector('.dashboard-footer'),bar=document.querySelector('.mobilebar,.mobile-navbar');
     const bottom=footer.getBoundingClientRect().bottom,nav=bar?.getBoundingClientRect();
     return {bottom,viewport:innerHeight,navTop:nav?.top,navHeight:nav?.height,clear:bottom<=innerHeight+1&&(!nav?.height||bottom<=nav.top+1)};
    });
    if(!footerPosition.clear)await page.screenshot({path:path.join(out,`footer-failure-${dashboard}-${width}.png`),animations:'disabled'});
    assert(footerPosition.clear,`${dashboard} ${width}: footer can be read above mobile navigation: ${JSON.stringify(footerPosition)}`);
    if(width===390)await page.screenshot({path:path.join(out,`${prefix?'reviewer':'company'}-${actor}-${dashboard}-footer.png`),animations:'disabled'});
    checks++;
   }
   // The header must travel with the document on every mobile dashboard.
   // For routes this also checks the mobile breakpoint and editor anchoring.
   for(const width of (dashboard==='routes'?[320,390,800]:[390])){
    await page.setViewportSize({width,height:600});
    await page.evaluate(()=>{document.scrollingElement.scrollTop=0;document.querySelector('.workspace')?.scrollTo(0,0);});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const before=await page.evaluate(()=>({header:document.querySelector('.head').getBoundingClientRect().top,bar:document.querySelector('.mobilebar,.mobile-navbar').getBoundingClientRect().top}));
    await page.locator('.head h1').hover();await page.mouse.wheel(0,400);
    await page.waitForFunction(()=>scrollY>40);
    const after=await page.evaluate(()=>({header:document.querySelector('.head').getBoundingClientRect().top,bar:document.querySelector('.mobilebar,.mobile-navbar').getBoundingClientRect().top,y:scrollY,workspace:document.querySelector('.workspace')?.scrollTop||0}));
    assert(Math.abs(before.header-after.header-after.y)<1,`${dashboard}: header scrolls with the document`);
    if(actor!=='driver-one')assert(Math.abs(before.bar-after.bar)<1,`${dashboard}: bottom navigation stays fixed`);
    if(dashboard==='routes')assert.equal(after.workspace,0,'Mobile routes no longer scroll an independent workspace');
    if(width===390)await page.screenshot({path:path.join(out,`${prefix?'reviewer':'company'}-${actor}-${dashboard}-mobile-scrolled.png`),animations:'disabled'});
   }
   if(dashboard==='routes'){
    await page.setViewportSize({width:320,height:600});
    const horizontal=await page.evaluate(()=>{const table=document.querySelector('#table-scroll');table.scrollLeft=60;return {overflow:table.scrollWidth>table.clientWidth,x:table.scrollLeft};});
    assert(horizontal.overflow&&horizontal.x>0,'Mobile route table keeps horizontal scrolling');
    await page.setViewportSize({width:390,height:600});
    await page.locator('#routes-body tr').first().scrollIntoViewIfNeeded();
    const savedScroll=await page.evaluate(()=>scrollY);
    await page.locator('#routes-body tr').first().click();
    await page.waitForFunction(()=>{const r=document.querySelector('#drawer').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1;});
    assert(await page.evaluate(()=>{const r=document.querySelector('#overlay').getBoundingClientRect();return r.top===0&&r.bottom===innerHeight;}),'Route overlay covers the viewport after page scrolling');
    await page.mouse.move(1,1);await page.mouse.wheel(0,300);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal(await page.evaluate(()=>scrollY),savedScroll,'Open route editor locks background scrolling');
    await page.locator('#f-name').fill('APP版面測試');
    await page.locator('#drawer [data-create-kind="region"]').click();
    await page.waitForFunction(()=>{const r=document.querySelector('#entity-modal').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1;});
    await page.screenshot({path:path.join(out,`${prefix?'reviewer':'company'}-${actor}-routes-nested-dialog.png`),animations:'disabled'});
    await page.locator('#entity-cancel').click();
    assert.equal(await page.locator('#f-name').inputValue(),'APP版面測試','Closing a nested dialog retains the unsaved route');
    await page.locator('#cancel-form').click();
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('#drawer')).visibility==='hidden');
    assert.equal(await page.locator('#overlay.open').count(),0);
    assert.equal(await page.evaluate(()=>scrollY),savedScroll,'Closing the route editor preserves page position');
    if(actor==='owner'){
     await page.locator('#tab-rates').click();await page.locator('#rates-body button').first().click();
     await page.waitForFunction(()=>{const r=document.querySelector('#rate-modal').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1;});
     await page.locator('#rate-cancel').click();await page.locator('#tab-routes').click();
    }
   }
   await page.setViewportSize({width:1366,height:900});
   await page.evaluate(()=>{document.scrollingElement.scrollTop=0;document.querySelector('.workspace')?.scrollTo(0,0);});
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   if(dashboard==='attendance'||dashboard==='monthly'){
    const monthly=dashboard==='monthly',input=page.locator('.compact-date-native');
    await input.fill(monthly?'2026-12':'2026-12-31');await input.dispatchEvent('change');
    await page.locator('.compact-date-arrow').last().click();
    assert.equal(await input.inputValue(),monthly?'2027-01':'2027-01-01');
    await input.fill(monthly?'2026-10':'2026-10-30');await input.dispatchEvent('change');
    assert.equal(await input.inputValue(),monthly?'2026-10':'2026-10-30');
    const date=await input.inputValue();
    await page.setViewportSize({width:390,height:900});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal(await input.inputValue(),date,'Switching to mobile retains the selected date');
    assert.equal(await page.locator('.desktop-date-actions').count(),0,'Desktop action wrapper is removed on mobile');
    if(actor==='driver-one'){
     assert.equal(await page.locator('.driver-toolbar #driver-date,.driver-toolbar #driver-refresh').count(),2,'Driver controls return to their original mobile toolbar');
     await page.locator('#driver-refresh').click();await page.waitForSelector(ready.attendance);
    }
    await page.evaluate(()=>{document.activeElement?.blur();document.scrollingElement.scrollTop=0;});
    await page.screenshot({path:path.join(out,`${prefix?'reviewer':'company'}-${actor}-${dashboard}-returned-mobile.png`),fullPage:true,animations:'disabled'});
    await page.setViewportSize({width:1366,height:900});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal(await page.locator('#head-actions .compact-date-native').count(),1,'Desktop control returns without duplication');
    if(actor==='driver-one'){
     assert.equal(await page.locator('#head-actions #driver-refresh').count(),1);
     await page.locator('#driver-refresh').click();await page.waitForSelector(ready.attendance);
    }
   }
   if(dashboard==='attendance'&&actor!=='driver-one'){
    await page.evaluate(()=>{
     plan143.open=true;plan143.month='2026-10';plan143.driver='driver-one';plan143.tab='apply';
     document.querySelector('#plan-panel').classList.add('show');document.querySelector('#plan-panel').setAttribute('aria-hidden','false');
     renderApply143();
    });
    for(const width of [320,390,1366]){
     await page.setViewportSize({width,height:900});
     const layout=await page.evaluate(()=>{
      const nav=document.querySelector('.plan-datebar'),label=nav.querySelector('.compact-date-label');
      const r=nav.getBoundingClientRect(),l=label.getBoundingClientRect(),buttons=[...nav.querySelectorAll('button')].map(e=>e.getBoundingClientRect());
      return {height:r.height,center:Math.abs((l.left+l.right-r.left-r.right)/2)<1,flanked:buttons[0].right<=l.left&&buttons[1].left>=l.right};
     });
     assert(layout.height===33&&layout.center&&layout.flanked,`Batch calendar ${width}: ${JSON.stringify(layout)}`);
     if(width===390)await page.screenshot({path:path.join(out,`${prefix?'reviewer':'company'}-${actor}-batch-calendar.png`),animations:'disabled'});
    }
    await page.evaluate(()=>{closePlan143();document.querySelector('#plan-content').replaceChildren();});
   }
   // Approximate Android text enlargement by doubling computed font sizes.
   // This supplements, and does not replace, the actual phone acceptance check.
   await page.setViewportSize({width:390,height:844});
   await page.evaluate(()=>{
    const sizes=[...document.querySelectorAll('body,body *')].map(e=>[e,parseFloat(getComputedStyle(e).fontSize)]);
    for(const [e,size]of sizes)if(Number.isFinite(size))e.style.fontSize=size*2+'px';
    document.scrollingElement.scrollTop=0;document.querySelector('.workspace')?.scrollTo(0,0);
   });
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${dashboard}: enlarged text overflow`);
   if(dashboard==='attendance'||dashboard==='monthly'){
    assert(await page.evaluate(()=>{
     const r=document.querySelector('.compact-date-navigation').getBoundingClientRect();
     return [...document.querySelectorAll('.compact-date-label,.compact-date-arrow,.compact-date-main svg')].every(e=>{const x=e.getBoundingClientRect();return x.left>=r.left-1&&x.right<=r.right+1;});
    }),'Enlarged date label/arrow controls remain inside the navigator');
   }
   assert.equal(errors.length,0,errors.join(';'));assert.equal(external.length,0);
   await page.screenshot({path:path.join(out,`${prefix?'reviewer':'company'}-${actor}-${dashboard}-large-text.png`),fullPage:true,animations:'disabled'});
   await context.close();console.log('PASS:',prefix||'company/',actor,dashboard);
  }
  console.log(`RESULT: ${checks} viewport checks plus 18 enlarged-text checks passed; screenshots in ${out}`);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
