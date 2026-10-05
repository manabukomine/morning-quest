const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const server = http.createServer((req,res) => {
  const file = path.join(root, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!file.startsWith(root + path.sep)) {res.writeHead(403).end(); return;}
  fs.readFile(file,(err,body) => {if(err) res.writeHead(404).end(); else {res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream');res.end(body);}});
});
(async () => {
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser = await chromium.launch({headless:true});
  const url = `http://127.0.0.1:${server.address().port}/`;
  async function fixture({local,remote,meta,offline=false,configured=true,delay=0}={}) {
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
    await page.addInitScript(({local,remote,meta,configured,delay})=> {
      if(local) localStorage.setItem('mqState_v2',JSON.stringify(local));
      if(meta) localStorage.setItem('mqCloudMeta_v1',JSON.stringify(meta));
      if(configured) localStorage.setItem('mqCloudConfig_v1',JSON.stringify({url:'https://test.supabase.co',key:'sb_publishable_test'}));
      window.fakeRemote=remote; window.calls=[]; window.fail=false;
      window.mockClient={auth:{getSession:async()=>({data:{session:{user:{id:'family'}}}}),signInWithPassword:async()=>({data:{user:{id:'family'}}}),signOut:async()=>{}},
        from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>{if(delay)await new Promise(r=>setTimeout(r,delay));return window.fail?{error:new Error('network')}:{data:structuredClone(window.fakeRemote)}}})})}),
        rpc:async(name,args)=> {window.calls.push(args);if(window.fail)return {error:new Error('network')};
          if(args.expected_revision!==(window.fakeRemote?.revision||0))return {data:null};
          window.fakeRemote={state:structuredClone(args.new_state),revision:args.expected_revision+1};
          return {data:{revision:window.fakeRemote.revision}};
        }};
    },{local,remote,meta,configured,delay});
    await page.route('**/supabase.min.js',r=>r.fulfill({contentType:'text/javascript',body:'window.supabase={createClient:()=>window.mockClient};'}));
    if(offline) await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
    await page.goto(url); await page.waitForFunction(()=>document.querySelector('#mqCloud'));
    await page.waitForTimeout(delay+150);
    return {page,context,errors};
  }
  const day = new Date().toISOString().slice(0,10);
  const seed=(pts=0)=>({version:2,done:{},bagPacked:{},totalPts:pts,spendablePts:pts,goalPts:pts,completedDates:{},streak:0,lastDate:day,soundMuted:true,soundVolPct:70,taskTimes:{},goalsAchieved:{}});
  let f=await fixture({local:seed(300)});
  assert.equal(await f.page.evaluate(()=>fakeRemote.state.totalPts),300,'first upload preserves old points');
  await f.page.evaluate(()=>{state.totalPts+=10;saveState()});await f.page.waitForTimeout(900);
  assert.equal(await f.page.evaluate(()=>fakeRemote.state.totalPts),310,'mutation uploads');assert.deepEqual(f.errors,[]); await f.context.close();
  f=await fixture({remote:{state:seed(600),revision:4}});
  assert.equal(await f.page.evaluate(()=>state.totalPts),600,'new device downloads'); await f.context.close();
  f=await fixture({local:seed(100),remote:{state:seed(600),revision:4}});
  assert.equal(await f.page.evaluate(()=>state.totalPts),100);assert.equal(await f.page.locator('#mqConflict').isVisible(),true);
  await f.page.getByRole('button',{name:'クラウドの記録を使う',exact:true}).click();await f.page.waitForTimeout(900);
  assert.equal(await f.page.evaluate(()=>state.totalPts),600);
  assert.equal(await f.page.evaluate(()=>JSON.parse(localStorage.getItem('mqCloudRecovery_conflict-local')).state.totalPts),100); await f.context.close();
  f=await fixture({local:seed(700),remote:{state:seed(600),revision:4},meta:{userId:'family',revision:3,dirty:true}});
  assert.equal(await f.page.evaluate(()=>calls.length),0,'offline divergence cannot upload');
  await f.page.getByRole('button',{name:'この端末の記録を使う',exact:true}).click();await f.page.waitForTimeout(900);
  assert.equal(await f.page.evaluate(()=>fakeRemote.state.totalPts),700);assert.equal(await f.page.evaluate(()=>fakeRemote.revision),5); await f.context.close();
  f=await fixture({local:seed(100),offline:true});
  await f.page.evaluate(()=>{state.totalPts+=10;saveState()});await f.page.waitForTimeout(900);
  assert.equal(await f.page.evaluate(()=>JSON.parse(localStorage.getItem('mqState_v2')).totalPts),110);assert.equal(await f.page.evaluate(()=>calls.length),0); await f.context.close();
  f=await fixture({local:seed(100),remote:{state:seed(100),revision:1},meta:{userId:'family',revision:1,dirty:false}});
  await f.page.evaluate(()=>{fakeRemote={state:{...state,totalPts:500},revision:2};state.totalPts=110;saveState()}); await f.page.waitForTimeout(900);
  assert.equal(await f.page.evaluate(()=>fakeRemote.state.totalPts),500,'CAS conflict retains other device');assert.equal(await f.page.locator('#mqConflict').isVisible(),true); await f.context.close();
  f=await fixture({local:seed(100),remote:{state:seed(100),revision:1},meta:{userId:'family',revision:1,dirty:false}});
  await f.page.evaluate(()=>{window.fail=true;state.totalPts=110;saveState()});await f.page.waitForTimeout(900);
  assert.equal(await f.page.evaluate(()=>JSON.parse(localStorage.getItem('mqCloudMeta_v1')).dirty),true);
  await f.page.evaluate(()=>{window.fail=false});await f.page.getByRole('button',{name:'🔄 今すぐ同期',exact:true}).click(); await f.page.waitForTimeout(200);
  assert.equal(await f.page.evaluate(()=>fakeRemote.state.totalPts),110);await f.context.close();
  f=await fixture({local:seed(100),remote:{state:seed(100),revision:1},meta:{userId:'family',revision:1,dirty:false}});
  await f.page.evaluate(()=>{localStorage.setItem('mqState_v2',JSON.stringify({...state,totalPts:500}));state.totalPts=110;saveState()});
  assert.equal(await f.page.evaluate(()=>state.totalPts),500,'stale tab cannot overwrite local snapshot');await f.context.close();
  console.log('PASS: migration, new device, initial conflict, offline conflict, offline save, CAS, retry, stale tab');
  await browser.close();server.close();
})().catch(e=>{console.error(e);server.close();process.exit(1)});
