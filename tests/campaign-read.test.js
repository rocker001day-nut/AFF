const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { read } = require('../app/campaign-read');
const { create } = require('../app/campaign-view-store');

const dates = ['2026-12-27', '2026-12-28', '2026-12-29'];
function fixture() {
  const store = create();
  const calls = [];
  const rows = dates.map((record_date,i) => ({record_date, id: 'id'+i, aff_revision:null, data:[{amount:i}]}));
  const client = { from(table) {
    assert.equal(table,'campaign_data');
    const call = {orders:[]};
    return {
      select(fields) {call.body = fields.split(',').includes('data');return this;},
      eq(field,value) {assert.deepEqual([field,value],['user_id','a']);return this;},
      order(field,{ascending}) {call.orders.push([field,ascending]);return this;},
      gte(field,value) {call.start=value;return this;},
      lte(field,value) {call.end=value;return this;},
      in(field,subset) {assert.equal(field,'record_date');call.subset=subset;return this;},
      async range(from,to) {
        assert.deepEqual(call.orders,[['record_date',true],['created_at',false]]);
        calls.push(call);
        if (client.onCall) client.onCall(call);
        const result = rows.filter(r => call.subset ? call.subset.includes(r.record_date)
          : r.record_date >= call.start && r.record_date <= call.end);
        const data = result.slice(from,to+1).map(({data,...rest}) => call.body ? {...rest,data} : rest);
        call.bytes = Buffer.byteLength(JSON.stringify(data));
        return {data:structuredClone(data)};
      }
    };
  }};
  const load = async (options={}) => {
    const records = await read({client,owner:'a',dates,store,assertOwner:id=>assert.equal(id,'a'),...options});
    for (const r of records) if (r.changed) await store.put('a',r.record_date,r.data,r.revision);
    return records;
  };
  return {load,calls,rows,client,store};
}

test('a cold range downloads once, a reopened unchanged range receives only stamps', async () => {
  const h = fixture();
  const first = await h.load();
  assert.equal(first.every(r=>r.changed),true);
  const warm = await h.load();
  assert.deepEqual(warm.map(r=>r.data),first.map(r=>r.data));
  assert.equal(warm.some(r=>r.changed),false);
  assert.deepEqual(h.calls.map(c=>c.body),[true,false]);
});

test('only modified dates need bodies, deletion clears the cached day, reinsertion is visible', async () => {
  const h = fixture();
  await h.load();
  h.rows[1].aff_revision='updated';
  h.rows[1].data=[{amount:55}];
  const removed = h.rows.pop();
  const next = await h.load();
  assert.deepEqual(h.calls[2].subset,[dates[1]]);
  assert.deepEqual(next.map(r=>r.data),[[{amount:0}],[{amount:55}],[]]);
  assert.equal((await h.store.get('a',dates[2])).revision,'empty');
  h.rows.push({...removed,id:'replacement'});
  assert.deepEqual((await h.load())[2].data,removed.data);
  assert.deepEqual(h.calls[4].subset,[dates[2]]);
});

test('the newest body stamps the cache even if it changed between both reads', async () => {
  const h = fixture();
  await h.load();
  h.rows[0].aff_revision = 'detected';
  h.client.onCall = call => {
    if (call.body) Object.assign(h.rows[0],{aff_revision:'newer',data:[{amount:42}]});
  };
  assert.equal((await h.load())[0].revision,'newer');
  assert.equal((await h.load())[0].changed,false);
  assert.equal(h.calls.length,4);
});

test('unversioned, wrong-owner or unavailable browser caches cannot replace cloud values', async () => {
  const h = fixture();
  await h.store.put('a',dates[0],[{amount:-1}]);
  await h.store.put('b',dates[1],[{amount:-2}],'id1');
  const previous={ownerId:'b',records:new Map([[dates[0],{revision:'id0',data:[{amount:-3}]}]])};
  assert.equal((await h.load({previous}))[0].data[0].amount,0);
  assert.equal((await h.load({store:{get(){throw Error('blocked');}}}))[1].data[0].amount,1);
  assert.deepEqual(h.calls.map(c=>c.body),[true,true]);
});

test('a failed body fetch never becomes an empty day or updates a confirmed revision', async () => {
  const h = fixture();
  await h.load();
  h.rows[0].aff_revision='changed';
  h.client.onCall = call => {if (call.body) throw Error('offline');};
  await assert.rejects(h.load(),/offline/);
  assert.equal((await h.store.get('a',dates[0])).revision,'id0');
});

test('large windows paginate and keep URLs bounded when many dates change', async () => {
  const h = fixture();
  const dates = Array.from({length:515},(_,i)=>new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10));
  h.rows.splice(0,3,...dates.map((record_date,i)=>({record_date,id:'row'+i,data:[{i}]})));
  assert.equal((await h.load({dates}))[514].data[0].i,514);
  assert.equal(h.calls.length,2);
  h.rows.forEach((r,i)=>r.aff_revision='v'+i);
  await h.load({dates});
  assert.ok(h.calls.slice(4).every(c=>c.body && c.subset.length<=60));
  assert.deepEqual(h.calls.slice(4).flatMap(c=>c.subset),dates);
});

const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
function extract(name) {
  const start = html.search(new RegExp('^    (?:async )?function '+name+'\\(', 'm'));
  assert.ok(start>=0);
  const tail=html.slice(start);
  return tail.slice(0,tail.search(/\n    (?:async )?function /));
}
function dashboard() {
  let time=1e6;
  const listeners={}, timers=[], calls={reads:0,renders:0,flush:0};
  const listen=(name,fn)=>listeners[name]=fn;
  const view={ownerId:'a',startDate:dates[0],endDate:dates[0],checkedAt:time,historyCheckedAt:time,
    syncVersion:0,records:new Map([[dates[0],{record_date:dates[0],revision:'old'}]])};
  const ctx=vm.createContext({
    Date:{now:()=>time},console,document:{hidden:false,addEventListener:listen,getElementById:()=>({addEventListener:listen})},
    window:{addEventListener:listen},navigator:{onLine:true},setInterval(fn,delay){timers.push({fn,delay});},
    campaignSyncRetryTimer:null,campaignEditTimer:null,currentUser:{id:'a'},campaignRefreshActive:false,
    isLoadingRows:false,campaignUploadActive:false,campaignViewReadFailed:false,campaignViewChoiceRevision:0,
    dashboardPageEl:{hidden:false},loadedCampaignView:view,rowsEl:{contains:()=>false},
    dateInput:{value:dates[0]},rangeEndInput:{value:dates[0]},supHistory:{refresh(){}},
    campaignSync:{list:()=>[],version:()=>0},syncCampaignNow(){},
    flushCampaignOutbox:async()=>{calls.flush++;return true;},
    fetchCampaignRecordsRange:async()=>{calls.reads++;return [...view.records.values()];},
    loadCampaignView:async()=>calls.renders++,loadCurrentView:async()=>calls.renders++
  });
  vm.runInContext(extract('refreshCampaignView')+'\n'+extract('bindCampaignSync')+'\nbindCampaignSync();',ctx);
  return {ctx,calls,listeners,timers,tick:ms=>time+=ms};
}

test('an idle hour has no dashboard reads or writes and active checks are coalesced',async()=>{
  const h=dashboard();
  assert.deepEqual(h.timers.map(t=>t.delay),[30000]);
  for(let i=0;i<120;i++){h.tick(30000);await h.timers[0].fn();}
  assert.deepEqual(h.calls,{reads:0,renders:0,flush:0});
  for(let i=0;i<60;i++){
    h.listeners.pointerover();h.listeners.wheel();
    await new Promise(resolve=>setImmediate(resolve));
    h.tick(60000);
  }
  assert.deepEqual(h.calls,{reads:12,renders:0,flush:0});
  h.listeners.focus();h.listeners.visibilitychange();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.reads,13);
});

test('background downloads yield to a new account, edits, navigation and hidden tabs',async()=>{
  for(const change of [c=>c.currentUser={id:'b'},c=>c.campaignSync.version=()=>1,
    c=>c.campaignViewChoiceRevision++,c=>c.document.hidden=true,c=>c.dateInput.value=dates[1]]) {
    const h=dashboard();
    h.ctx.fetchCampaignRecordsRange=async()=>{change(h.ctx);return [{record_date:dates[0],revision:'new'}];};
    await h.ctx.refreshCampaignView('online');
    assert.equal(h.calls.renders,0);
  }
  const h=dashboard();
  h.ctx.fetchCampaignRecordsRange=async()=>[{record_date:dates[0],revision:'new'}];
  await h.ctx.refreshCampaignView('online');
  assert.equal(h.calls.renders,1);
});

test('pending uploads skip offline intervals and back off until an explicit reconnect',async()=>{
  const h=dashboard();
  h.ctx.campaignSync.list=()=>[{}];
  h.ctx.flushCampaignOutbox=async()=>{h.calls.flush++;return false;};
  h.ctx.navigator.onLine=false;
  await h.timers[0].fn();
  assert.equal(h.calls.flush,0);
  h.ctx.navigator.onLine=true;
  for(let i=0;i<10;i++){h.tick(30000);await h.timers[0].fn();}
  assert.equal(h.calls.flush,3);
  await h.listeners.online();
  assert.equal(h.calls.flush,4);
});
