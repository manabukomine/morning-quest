// Dependency-free integration harness for cloud-sync.js. Real browser QA remains separate.
const vm = require('node:vm');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../cloud-sync.js'),'utf8');
const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const stateCode = html.slice(html.indexOf('function defaultState()'),html.indexOf('function getTodayPts()'));
const day = new Date().toISOString().slice(0,10);
const seed=(pts=0)=>({version:2,done:{},bagPacked:{},totalPts:pts,spendablePts:pts,goalPts:pts,completedDates:{},streak:0,lastDate:day,soundMuted:true,soundVolPct:70,taskTimes:{},goalsAchieved:{}});
function fixture({local,remote=null,meta,offline=false,configured=true,delay=0,writeDelay=0,user='family'}={}) {
  const nodes={},data={},timers=new Set(),events={},calls=[],alerts=[];
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.events={};this.hidden=false;this.style={};this.value='';}
    appendChild(e){this.children.push(e);if(e.id)nodes[e.id]=e;return e;}
    setAttribute(){}
    addEventListener(k,f){this.events[k]=f;}
    set innerHTML(s){this.html=s;for(const m of s.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g)){let e=new Element(m[1]);e.id=m[2];e.hidden=m[0].includes(' hidden');nodes[e.id]=e;this.children.push(e);}let b=new Element('button');b.textContent='この端末を接続';nodes.mqConnect.appendChild(b);}
    querySelectorAll(tag){return this.children.filter(e=>e.tag===tag);}
    querySelector(tag){return this.children.find(e=>e.tag===tag);}
  }
  const localStorage={getItem:k=>data[k]??null,setItem:(k,v)=>data[k]=String(v),removeItem:k=>delete data[k]};
  if(local)localStorage.setItem('mqState_v2',JSON.stringify(local));
  if(meta)localStorage.setItem('mqCloudMeta_v1',JSON.stringify(meta));
  if(configured)localStorage.setItem('mqCloudConfig_v1',JSON.stringify({url:'https://test.supabase.co',key:'sb_publishable_test'}));
  const server={row:structuredClone(remote),fail:false};
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const mock={auth:{getSession:async()=>({data:{session:{user:{id:user}}}}),signInWithPassword:async()=>({data:{user:{id:user}}}),signOut:async()=>{}},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>{await wait(delay);return server.fail?{error:Error('network')}:{data:structuredClone(server.row)}}})})}),rpc:async(_,args)=>{calls.push(structuredClone(args));await wait(writeDelay);if(server.fail)return {error:Error('network')};if(args.expected_revision!==(server.row?.revision||0))return {data:null};server.row={state:structuredClone(args.new_state),revision:args.expected_revision+1};return {data:{revision:server.row.revision}};}};
  const ctx=vm.createContext({console,JSON,Number,Object,Array,String,Date,Promise,RegExp,atob,localStorage,STORAGE_KEY:'mqState_v2',todayKey:()=>day,supabase:{createClient:()=>mock},navigator:{onLine:!offline},document:{body:new Element('body'),createElement:t=>new Element(t),getElementById:k=>nodes[k],addEventListener:(k,f)=>events[k]=f},alert:m=>alerts.push(m),confirm:()=>true,renderTasks(){},renderBag(){},renderProgress(){},renderRewards(){},renderGoals(){},updateTimerWithSound(){},showBackupModal(raw){ctx.exported=JSON.parse(raw);},setTimeout:(fn,ms)=>{const id=setTimeout(()=>{timers.delete(id);fn()},ms);timers.add(id);return id},clearTimeout:id=>{clearTimeout(id);timers.delete(id)},setInterval:()=>0});
  ctx.window=ctx;ctx.addEventListener=(k,f)=>events[k]=f;
  vm.runInContext(stateCode,ctx);vm.runInContext(source,ctx);
  return {ctx,data,nodes,server,calls,alerts,events,wait,dispose:()=>timers.forEach(clearTimeout),run:s=>vm.runInContext(s,ctx),click:async text=>{for(const n of Object.values(nodes)){const b=n.children.find(x=>x.textContent===text);if(b){await b.events.click();return;}}const b=ctx.document.body.children[0].children.find(x=>x.textContent===text);if(b){await b.events.click();return;}throw Error('Button missing '+text);}};
}
(async()=>{
 let f=fixture({local:seed(300)});await f.wait(50);assert.equal(f.server.row.state.totalPts,300);f.run('state.totalPts+=10;saveState()');await f.wait(800);assert.equal(f.server.row.state.totalPts,310);f.dispose();
 f=fixture({remote:{state:seed(600),revision:4}});await f.wait(50);assert.equal(f.ctx.state.totalPts,600);f.dispose();
 f=fixture({local:seed(100),remote:{state:seed(600),revision:4}});await f.wait(50);assert.equal(f.ctx.state.totalPts,100);assert.equal(f.nodes.mqConflict.hidden,false);assert.equal(f.calls.length,0);await f.click('クラウドの記録を使う');await f.wait(800);assert.equal(f.ctx.state.totalPts,600);assert.equal(JSON.parse(f.data.mqCloudRecovery_conflict_local||f.data['mqCloudRecovery_conflict-local']).state.totalPts,100);f.dispose();
 f=fixture({local:seed(700),remote:{state:seed(600),revision:4},meta:{userId:'family',revision:3,dirty:true}});await f.wait(50);assert.equal(f.calls.length,0);await f.click('この端末の記録を使う');await f.wait(800);assert.equal(f.server.row.state.totalPts,700);assert.equal(f.server.row.revision,5);f.dispose();
 f=fixture({local:seed(100),offline:true});f.run('state.totalPts+=10;saveState()');await f.wait(800);assert.equal(JSON.parse(f.data.mqState_v2).totalPts,110);assert.equal(f.calls.length,0);f.dispose();
 f=fixture({local:seed(100),remote:{state:seed(100),revision:1},meta:{userId:'family',revision:1,dirty:false}});await f.wait(50);f.server.row={state:seed(500),revision:2};f.run('state.totalPts=110;saveState()');await f.wait(800);assert.equal(f.server.row.state.totalPts,500);assert.equal(f.nodes.mqConflict.hidden,false);f.dispose();
 f=fixture({local:seed(100),remote:{state:seed(100),revision:1},meta:{userId:'family',revision:1,dirty:false}});await f.wait(50);f.server.fail=true;f.run('state.totalPts=110;saveState()');await f.wait(800);assert.equal(JSON.parse(f.data.mqCloudMeta_v1).dirty,true);f.server.fail=false;await f.click('🔄 今すぐ同期');assert.equal(f.server.row.state.totalPts,110);f.dispose();
 f=fixture({local:seed(100),remote:{state:seed(100),revision:1},meta:{userId:'family',revision:1,dirty:false}});await f.wait(50);f.data.mqState_v2=JSON.stringify(seed(500));f.run('state.totalPts=110;saveState()');assert.equal(f.ctx.state.totalPts,500);assert.equal(f.alerts.length,1);f.dispose();
 f=fixture({remote:{state:seed(600),revision:4},delay:80});f.run('state.totalPts=10;saveState()');await f.wait(150);assert.equal(f.ctx.state.totalPts,10);assert.equal(f.nodes.mqConflict.hidden,false);f.dispose();
 f=fixture({local:seed(100),writeDelay:150});await f.wait(50);f.run('state.totalPts=110;saveState()');await f.wait(1200);assert.equal(f.server.row.state.totalPts,110,'change while upload in flight is retried');f.dispose();
 f=fixture({local:seed(100),remote:{state:seed(100),revision:1},meta:{userId:'different',revision:1,dirty:true}});await f.wait(50);assert.equal(f.calls.length,0);assert.equal(f.ctx.state.totalPts,100);f.dispose();
 f=fixture({local:seed(100),remote:{state:seed(100),revision:1},meta:{userId:'family',revision:1,dirty:false}});await f.wait(50);f.run('state=defaultState();saveState()');await f.wait(800);assert.equal(f.server.row.state.totalPts,0,'explicit reset syncs');f.dispose();
 // importData()'s object literal inserts keys in a different order than defaultState()/loadState().
 // Reproduce that shape directly (reverse key order, same content) to prove the initial-conflict
 // comparison is key-order independent rather than relying on the real importData() being invoked.
 // Scramble synchronously, before the first cycle()'s own getSession() await lets it run, so this
 // exercises the same first-contact comparison the other initial-fetch cases above do.
 f=fixture({local:seed(300),remote:{state:seed(300),revision:4}});
 f.run("var r={};Object.keys(state).slice().reverse().forEach(function(k){r[k]=state[k];});state=r;localStorage.setItem(STORAGE_KEY,JSON.stringify(state));");
 await f.wait(100);
 assert.equal(f.nodes.mqConflict.hidden,true,'identical content with reordered keys must not show a conflict');f.dispose();
 console.log('PASS: 13 cases — migration, download, both conflict choices, offline save, CAS, retry, stale tab, initial fetch race, upload race, account isolation, reset, key-order-independent comparison');
})().catch(e=>{console.error(e);process.exit(1)});
