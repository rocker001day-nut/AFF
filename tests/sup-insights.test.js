const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../app/sup-insights');
const endDate = '2026-12-29';
const date = offset => new Date(Date.UTC(2026,11,29-offset)).toISOString().slice(0,10);
const day = (offset,...rows) => ({date:date(offset),rows});
const part = (overrides={}) => ({
  account:'11',accountName:'Mission',campaignId:'123',team:'NUT',tag:'P',
  spend:100,clicks:50,impressions:1000,budget:150,status:'Active',...overrides
});
const row = (shopeeIncome=60,ad=part(),name='SUP1') => ({
  name,shopeeIncome,lazadaIncome:0,orders:3,adCost:ad.spend,_metaAds:[ad]
});
const run = (days,opts={}) => analyze(days,{endDate,...opts});
const one = (days,opts) => run(days,opts).items[0];
const series = (n,ad) => Array.from({length:n},(_,i)=>day(i,row(60,ad)));

test('daily SUP results merge exact identifiers, preserve fractions and use weighted ratios',()=>{
  const days=[day(1,row(10,part({spend:20,clicks:10,impressions:500}),' sup1 ')),
    day(0,row(70.005,part(),'SUP1 | First'),{...row(0,part({campaignId:'456',spend:50,clicks:20,impressions:500}),'SUP1 | Second'),lazadaIncome:9.995},
      row(100,part({campaignId:'789'}),'SUP10'),row(10,part({campaignId:'777'}),'SUP1-AS'),
      {...row(1000),platform:'Live สด'})];
  const before=structuredClone(days);
  const report=run(days);
  assert.equal(report.items.length,3);
  const x=report.items.find(x=>x.name==='SUP1');
  assert.equal(x.daily.at(-1).profit,-70);
  assert.equal(x.profit,-80);
  assert.equal(x.spend,170);
  assert.equal(x.income,90);
  assert.equal(x.roi,-80/170*100);
  assert.equal(x.clicks,80);
  assert.equal(x.cpc,170/80);
  assert.equal(x.epc,90/80);
  assert.equal(x.ctr,4);
  assert.equal(x.cpm,85);
  assert.equal(x.conversionRate,9/80*100);
  assert.equal(x.lossStreak,2);
  assert.equal(x.activeDays,2);
  assert.equal(x.missingDays,5);
  assert.deepEqual(days,before);
});

test('legacy imports retain actual totals and streaks but cannot trigger CPC-based reductions',()=>{
  const records=Array.from({length:7},(_,i)=>day(i,{name:'abc',adCost:100,shopeeIncome:70}));
  const x=one(records);
  assert.equal(x.profit,-210);
  assert.equal(x.profit3,-90);
  assert.equal(x.lossStreak,7);
  assert.equal(x.category,'watch');
  assert.equal(x.cpc,null);
  assert.equal(x.epc,null);
  assert.equal(x.clicks,null);
  assert.equal(x.budget,null);
  assert.deepEqual(run(records,{team:'NUT'}).items,[]);
});

test('missing calendar days, zero spend, zero commission and break-even are distinct',()=>{
  const records=[day(0,row()),day(1,row()),day(3,row()),day(4,row(0)),day(5,row(20,part({spend:0}))),day(6,row(100.004))];
  const report=run(records);
  const x=report.items[0];
  assert.deepEqual(report.missingDates,[date(2)]);
  assert.equal(x.lossStreak,2);
  assert.equal(x.daily[4].missing,true);
  assert.equal(x.daily[4].spend,null);
  assert.equal(x.daily[4].profit,null);
  assert.equal(x.daily[2].profit,-100);
  assert.equal(x.daily[2].roi,-100);
  assert.equal(x.daily[1].profit,20);
  assert.equal(x.daily[1].roi,null);
  assert.equal(x.profit3,-80);
  assert.equal(one([day(0,row(0))]).category,'review');
  assert.equal(one([day(0,row(0))]).lossStreak,1);
  assert.equal(one([day(0,row(100.004))]).winStreak,0);
  assert.equal(one([day(0,row(100.004))]).lossStreak,0);
  const earlier=one([day(5,row())]);
  assert.equal(earlier.profit3,null);
  assert.equal(earlier.lossStreak,0);
  assert.equal(earlier.budget,null);
  assert.equal(earlier.category,'review');
});

test('cross-account filter retains spend, blocks commission guessing, and keeps all filter choices',()=>{
  const records=[day(0,row(120),row(80,part({account:'22',accountName:'App',campaignId:'456',
    team:'SWI',tag:'',spend:60,clicks:15}),'sup1'))];
  const x=one(records);
  assert.equal(x.profit,40);
  assert.equal(x.budget,300);
  assert.deepEqual(x.budgets,[150,150]);
  for(const opts of [{account:'11'},{team:'nut'},{tag:'P'}]) {
    const result=run(records,opts);
    const y=result.items[0];
    assert.deepEqual(result.accounts,['11','22']);
    assert.equal(result.accountLabels['22'],'App');
    assert.deepEqual(result.teams,['NUT','SWI']);
    assert.deepEqual(result.tags,['P']);
    assert.equal(y.spend,100);
    assert.equal(y.cpc,2);
    assert.equal(y.epc,null);
    assert.equal(y.profit,null);
    assert.equal(y.profit3,null);
    assert.equal(y.income,null);
    assert.equal(y.orders,null);
    assert.equal(y.roi,null);
    assert.equal(y.ambiguous,true);
    assert.equal(y.budget,null);
    assert.equal(y.category,'review');
  }
  assert.equal(run(records,{account:'11',team:'SWI'}).items.length,0);
  assert.equal(one([day(0,row(120))],{account:'11',team:'NUT',tag:'P'}).profit,20);
});

test('missing clicks, zero clicks, incomplete campaign metadata and stale costs are guarded',()=>{
  const zero=one([day(0,row(80,part({clicks:0})))]);
  assert.equal(zero.clicks,0);
  assert.equal(zero.cpc,null);
  assert.equal(zero.conversionRate,null);
  assert.equal(zero.ctr,0);
  const partial=one([day(0,row()),day(1,row(10,part({clicks:null})))]);
  assert.equal(partial.clicks,null);
  assert.equal(partial.ctr,null);
  assert.equal(partial.cpm,100);
  const changed=[day(0,{...row(),adCost:145})];
  const manual=one(changed);
  assert.equal(manual.spend,145);
  assert.equal(manual.cpc,null);
  assert.equal(manual.category,'review');
  assert.equal(run(changed,{account:'11'}).items.length,0);
  const mixed=one([day(0,row(),{name:'SUP1',adCost:10})],{account:'11'});
  assert.equal(mixed.profit,null);
  assert.equal(mixed.ambiguous,true);
});

test('only explicit active daily campaign budgets with unique IDs are simulated',()=>{
  for(const override of [{campaignId:''},{account:''},{status:'Paused'},{status:''},{budget:null}]) {
    assert.equal(one([day(0,row(20,part(override)))]).budget,null);
  }
  const shared=run([day(0,row(),row(30,part(),'SUP2'))]);
  assert.ok(shared.items.every(x=>x.budget===null));
  const changing=one([day(1,row(10,part({budget:70}))),day(0,row())]);
  assert.equal(changing.budget,150);
});

test('recommendations separate expensive streaks, inexpensive clicks, missing data and recoveries',()=>{
  assert.equal(one(series(7)).category,'stop');
  assert.equal(one(series(7),{threshold:2}).category,'watch');
  assert.equal(one(series(3)).category,'reduce');
  assert.equal(one(series(3),{minDays:4}).category,'watch');
  assert.equal(one(series(7,part({clicks:500}))).category,'watch');
  assert.equal(one([day(0,row(130)),day(1,row(60))]).category,'rebound');
  assert.equal(one([day(0,row(130)),day(1,row(120)),day(2,row(110))]).category,'grow');
  assert.equal(one([...series(6),day(6,row(0))]).category,'review');
});

test('align current and previous dates without treating an absent prior period as zero',()=>{
  const records=Array.from({length:60},(_,i)=>day(i,row(i<30?110:50)));
  const x=one(records,{window:30});
  assert.equal(x.profit3,30);
  assert.equal(x.profit7,70);
  assert.equal(x.profit14,140);
  assert.equal(x.profit30,300);
  assert.equal(x.previousProfit,-1500);
  assert.equal(x.previousDays,30);
  assert.equal(x.previousRoi,-50);
  assert.equal(x.firstObserved,date(59));
  assert.equal(one(series(7)).previousProfit,null);
  assert.deepEqual(run([]).items,[]);
  assert.deepEqual(analyze([],{endDate:'2024-03-01'}).dates.slice(-2),['2024-02-29','2024-03-01']);
  assert.throws(()=>run([],{endDate:'2026-02-29'}),/วันที่/);
});

test('a missing platform report or a zero-click day blocks strong recommendations, not recorded streaks',()=>{
  const inputs=series(7);
  for (const day of inputs.slice(1)) day.rows.push({name:'OTHER',lazadaIncome:20});
  const gap=one(inputs,{team:'NUT'});
  assert.equal(gap.lossStreak,7);
  assert.equal(gap.profit,-280);
  assert.equal(gap.category,'review');
  assert.match(gap.reason,/Lazada/);
  inputs[0].rows[0]._affiliateImports=[{platform:'Lazada',income:0,active:false}];
  assert.equal(one(inputs).category,'review');
  inputs[0].rows[0]._affiliateImports[0].active=true;
  assert.equal(one(inputs).category,'stop');
  inputs[3].rows[0]._metaAds[0].clicks=0;
  assert.equal(one(inputs).category,'watch');
  const winners=series(3);
  winners.forEach(day=>day.rows[0].shopeeIncome=150);
  winners[1].rows[0]._metaAds[0].clicks=null;
  assert.equal(one(winners).winStreak,3);
  assert.equal(one(winners).category,'watch');
  const stale=[day(0,row(50,part({sup:'wrong SUP'})))];
  assert.equal(one(stale).category,'review');
  assert.equal(run(stale,{team:'NUT'}).items.length,0);
});

test('only active reconciled commission statuses are attributed and shared SUPs stay unallocated',()=>{
  const {merge}=require('../app/affiliate-imports');
  const input=[{supName:'SUP1',total:50,orders:2}];
  const options={mode:'add',id:'a'.repeat(64),commissionBySup:new Map([['sup1',
    {approved:20,pending:30,counts:{approved:1,pending:1}}]])};
  const imported=merge([row(0)],'Shopee',input,options).rows;
  assert.equal(merge(imported,'Shopee',input,options).skippedGroups,1);
  const result=one([day(0,...imported),day(1,row(10))]);
  assert.deepEqual(result.commission,{approved:20,pending:30,completed:0,cancelled:0,unknown:10});
  assert.equal(result.income,60);
  assert.equal(one([day(0,{...imported[0],shopeeIncome:40})]).commission,null);
  const shared={...imported[0],adCost:200,_metaAds:[part(),part({account:'22',campaignId:'abc'})]};
  assert.equal(one([day(0,shared)],{account:'11'}).commission,null);
  const replacement=merge(imported,'Shopee',input,{...options,mode:'replace',id:'b'.repeat(64),
    commissionBySup:new Map([['sup1',{completed:50,counts:{completed:2}}]])}).rows;
  assert.deepEqual(one([day(0,...replacement)]).commission,{approved:0,pending:0,completed:50,cancelled:0,unknown:0});
});

test('legacy and commission-only SUPs remain filterable in each unassigned group without duplicating money',()=>{
  const records=[day(0,
    {name:'Older',adCost:150,shopeeIncome:130},
    {name:'Commission',lazadaIncome:45},
    row(55,part({team:'',tag:''}),'Tracked'),
    {name:'Tracked',lazadaIncome:25},
    row(50,part({account:'22',campaignId:'b'}),'Complete'))];
  const report=run(records);
  assert.deepEqual(report.unassigned,{account:2,team:3,tag:3});
  assert.deepEqual(report.supNames,['Commission','Complete','Older','Tracked']);
  const list=opts=>run(records,opts).items.map(x=>x.name).sort();
  assert.deepEqual(list({unassigned:['account','team','tag']}),['Commission','Older']);
  assert.deepEqual(list({account:'11',unassigned:['team','tag']}),['Tracked']);
  assert.equal(one(records,{account:'11'}).profit,-20);
  assert.deepEqual(list({team:'NUT',unassigned:['account']}),[]);
  assert.deepEqual(list({unassigned:['team']}),['Commission','Older','Tracked']);
});

test('manual groups fill only missing fields and never modify original ad rows or grant a verified budget',()=>{
  const groups=new Map([['sup1',{account:'manual',team:'NEW',tag:'BOOST'}]]);
  const records=[day(0,row(160)),day(1,{name:'sUp1',adCost:45,shopeeIncome:55}),
    day(2,row(10,part({account:'',accountName:'',team:'',tag:'',campaign:'SUP1 [SWI] {P}'})))];
  const original=structuredClone(records);
  const r=run(records,{groups});
  assert.deepEqual(r.accounts,['11','manual']);
  assert.deepEqual(r.teams,['NEW','NUT','SWI']);
  assert.deepEqual(r.tags,['BOOST','P']);
  assert.deepEqual(r.unassigned,{account:0,team:0,tag:0});
  assert.equal(r.manualCount,1);
  const assigned=one(records,{groups,team:'NEW'});
  assert.equal(assigned.spend,45);
  assert.equal(assigned.profit,10);
  assert.equal(assigned.cpc,null);
  assert.equal(assigned.manual,true);
  assert.equal(one(records,{groups,account:'11'}).profit,60);
  assert.equal(one(records,{groups,team:'SWI'}).daily.at(-3).budget,null);
  assert.equal(one(records,{groups}).profit,one(records).profit);
  assert.deepEqual(records,original);
});

test('a partially unassigned shared SUP shows only its own costs, with no replicated commissions or clicks',()=>{
  const records=[day(0,row(130),{name:'SUP1',adCost:15})];
  const unknown=one(records,{unassigned:['account']});
  assert.equal(unknown.spend,15);
  assert.equal(unknown.profit,null);
  assert.equal(unknown.clicks,null);
  assert.equal(unknown.ambiguous,true);
  const known=one(records,{account:'11'});
  assert.equal(known.spend,100);
  assert.equal(known.profit,null);
  assert.equal(known.clicks,50);
  assert.equal(one(records).profit,15);
  assert.equal(one(records).clicks,null);
  const mismatch=[day(0,{...row(120),adCost:180})];
  assert.equal(one(mismatch,{unassigned:['team']}).profit,-60);
  assert.equal(one(mismatch,{unassigned:['team']}).category,'review');
  assert.deepEqual(run(mismatch).teams,[]);
});
