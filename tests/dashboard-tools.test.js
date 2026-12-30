const test=require('node:test');
const assert=require('node:assert/strict');
const {summarize,daysEnding}=require('../app/dashboard-tools');
const {run}=require('../app/meta-review');
const split = name=>({supId:name});
const part=(account,team,spend,overrides={})=>({account,team,spend,clicks:25,budget:80,
  status:'active',sup:'demo',campaign:account+'_demo',campaignId:'ID'+account,...overrides});
const parts=[part('A','NUT',100),part('B','SWI',60)];
const legacy={name:'Demo',adCost:160,shopeeIncome:200};
const day={...legacy,_metaAds:parts};

test('report dates use calendar days across year end',()=>{
  assert.deepEqual(daysEnding('2027-01-01',3),['2026-12-30','2026-12-31','2027-01-01']);
});
test('account and team tables separate costs and never duplicate shared commission',()=>{
  const items=summarize([day],'account',split);
  assert.equal(items.length,2);
  assert.deepEqual(items.map(g=>g.spend),[100,60]);
  assert.deepEqual(items.map(g=>g.cpc),[4,2.4]);
  assert.ok(items.every(g=>g.profit===null && g.roi===null && g.shared===1));
  const team=summarize([{...day,_metaAds:parts.map(p=>({...p,team:'NUT'}))}],'team',split);
  assert.deepEqual(team.map(g=>[g.name,g.profit,g.roi,g.budget,g.active]),[['[NUT]',40,25,160,2]]);
});
test('missing and partial budgets never fall back to spend',()=>{
  assert.equal(summarize([legacy],'account',split)[0].budget,null);
  assert.equal(summarize([legacy],'account',split)[0].name,'ไม่ระบุ');
  const [team]=summarize([{...day,_metaAds:[parts[0],part('B','NUT',60,{status:'paused'})]}],'team',split);
  assert.equal(team.budget,80);
  assert.equal(team.paused,1);
  const duplicateCost=summarize([day,day],'account',split);
  assert.ok(duplicateCost.every(g=>g.budget===null));
});
function report(options={}) {
  const rows=new Map([['2026-12-28',[legacy]],['2026-12-29',[day]]]),writes=[];
  const conf={parsed:{byDate:new Map([...rows.keys()].map(d=>[d,parts])),total:320},
    guard(){},file:{name:'cost.csv'},readDays:async()=>structuredClone(rows),fingerprint:JSON.stringify,
    saveDay:async(date,items)=>{writes.push(date);rows.set(date,items);},...options};
  return {rows,writes,conf};
}
test('cancel never writes, legacy costs need a complete replacement, retry matches saved items',async()=>{
  const h=report({review:async({plans})=>{
    assert.match(plans.merge.error,/ไม่มีข้อมูลแยกบัญชี/);
    assert.equal(plans.replace.after,320);
    return null;
  }});
  assert.equal((await run(h.conf)).cancelled,true);
  assert.equal(h.writes.length,0);
  await run({...h.conf,review:async()=> 'replace'});
  assert.deepEqual(h.writes,['2026-12-28']);
  assert.equal(h.rows.get('2026-12-28')[0].shopeeIncome,200);
  await run({...h.conf,review:async()=> 'merge'});
  assert.equal(h.writes.length,1);
});
test('a date edited during review cancels the whole preview before any write',async()=>{
  const h=report();
  await assert.rejects(run({...h.conf,review:async()=>{
    h.rows.set('2026-12-29',[{...day,shopeeIncome:99}]);return 'replace';
  }}),/เปลี่ยนระหว่างตรวจ/);
  assert.equal(h.writes.length,0);
});
test('an owner or file switch during upload preview cannot save',async()=>{
  let active=true;
  const h=report({guard(){if(!active)throw Error('changed');},review:async()=>{active=false;return 'replace';}});
  await assert.rejects(run(h.conf),/changed/);
  assert.equal(h.writes.length,0);
});

test('the daily account breakdown uses manual groups without overwriting reports, phony budgets or missing commissions',()=>{
  const labels=new Map([['demo',{account:'Legacy account',team:'NUT'}]]);
  const [group]=summarize([legacy],'account',split,labels);
  assert.equal(group.name,'Legacy account');
  assert.equal(group.profit,40);
  assert.equal(group.manual,true);
  assert.equal(group.budget,null);
  assert.equal(group.cpc,null);
  const items=summarize([day],'account',split,labels);
  assert.deepEqual(items.map(i=>i.name),['A','B']);
  assert.ok(items.every(i=>i.profit===null));
  const [joined]=summarize([{...day,_metaAds:[parts[0]],adCost:100},{name:'demo',lazadaIncome:10}],'account',split,labels);
  assert.equal(joined.profit,110);
  assert.equal(joined.spend,100);
  assert.equal(legacy._metaAds,undefined);
});
