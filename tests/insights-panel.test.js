const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../app/sup-insights");
const { bind, filterItems, simulate, csv } = require("../app/insights-panel");

const end = "2026-12-29";
function days(n = 14) {
  return Array.from({length:n},(_, i) => ({
    date:new Date(Date.parse(end) - 86400000 * (n-i-1)).toISOString().slice(0,10),
    rows:[
      {name:'<Loss>',shopeeIncome:10,adCost:100},
      {name:'Gain',lazadaIncome:120,adCost:90,_metaAds:[{account:'acct',team:'SWI',tag:'P',clicks:90,impressions:120,spend:90}]}
    ]
  }));
}

test('loss sort compares money, keeps missing profits last, and streak filters do not require clicks', () => {
  const options={card:'all',status:'',search:'',sort:'loss'};
  const items=[{name:'unknown',profit:null,roi:null},{name:'A',profit:-20,roi:-100,lossStreak:3},
    {name:'big',profit:-900,roi:-20,lossStreak:7},{name:'gain',profit:20,roi:10,winStreak:4}];
  const pick = overrides=>filterItems(items,{...options,...overrides}).map(x=>x.name);
  assert.deepEqual(pick({}),['big','A','gain','unknown']);
  assert.deepEqual(pick({sort:'profit'}),['gain','A','big','unknown']);
  assert.deepEqual(pick({card:'loss3'}),['big','A']);
  assert.deepEqual(pick({card:'loss7',search:"BIG"}),['big']);
  assert.deepEqual(pick({card:'gain3'}),['gain']);
});

test('minimum applies to each eligible campaign and excludes ambiguous or absent budgets', () => {
  const items=[{budget:150,budgets:[100,50]},{budget:null,spend:300},{budget:20},{budget:500,ambiguous:true}];
  assert.deepEqual(simulate(items,-40,45),{count:2,before:170,after:125,delta:-45});
  assert.equal(items[0].budgets[0],100);
});

test('CSV export escapes formula-like names, preserves signed numbers and missing click values',()=>{
  const result=analyze(days(),{endDate:end});
  const loss=result.items.find(x=>x.name==='<Loss>');
  const text=csv([{...loss,name:' =A1,"bad"\n'}],result);
  assert.match(text,/^\uFEFF/);
  assert.equal(text.split('\r\n').length,2);
  assert.ok(text.includes("\x22' =A1,\x22\x22bad\x22\x22 "));
  assert.ok(text.includes(',-630,-90,'));
  assert.ok(!text.includes("Gain"));
  assert.doesNotMatch(text,/undefined|NaN|Infinity/);
});

// Small DOM adapter for the panel's delegated events. No browser, storage or network needed.
function panel(loadDays, extra={}) {
  const values={sort:"loss",minDays:"3",threshold:"1",change:"-20",floor:"45"};
  const listeners={}, fields=new Map();
  const prop = (name,key='field') => {
    const id=key+name;
    if (!fields.has(id)) fields.set(id,{
      value:values[name]||'', dataset:{[key]:name}, focus(){}, setAttribute(){},
      get valueAsNumber(){return +this.value;}, checkValidity(){return true;}
    });
    return fields.get(id);
  };
  const root={
    addEventListener:(key,fn)=>listeners[key]=fn,
    querySelector(sel) {
      const [,type,key]=sel.match(/\[data-(\w+)="([^"]+)"\]/);
      return prop(key,type);
    },
    querySelectorAll(){return [];},setAttribute(){},removeAttribute(){},replaceChildren(){fields.clear();}
  };
  let closed=false;
  const ui=bind({root,analyze,loadDays,...extra,onClose(){closed=true;}});
  ui.show(days(),end);
  return {
    ...ui,root,prop, closed:()=>closed,
    click:dataset=>listeners.click({target:{closest:()=>({dataset})}}),
    change:(field,value)=>listeners.change({target:Object.assign(prop(field),value)}),
    html:()=>prop('table','ip').innerHTML,
    note:()=>prop('message','ip').textContent
  };
}

test('full panel filters by account, shows daily returns, selects filtered rows, and releases data on close',()=>{
  const p=panel();
  assert.ok(p.html().includes('&lt;Loss&gt;'));
  assert.ok(!p.html().includes('<Loss>'));
  p.click({card:'loss7'});
  assert.doesNotMatch(p.html(),/Gain/);
  p.click({expand:'0'});
  assert.match(p.html(),/29\/12/);
  assert.match(p.html(),/-90\.00%/);
  p.change('all',{checked:true});
  assert.equal(p.prop('export','action').disabled,false);
  p.click({action:'clear'});
  p.change('account',{value:'acct'});
  assert.ok(!p.html().includes('Loss'));
  assert.ok(p.html().includes('Gain'));
  assert.equal(p.prop('export','action').disabled,true);
  p.click({action:'close'});
  assert.ok(p.closed() && p.root.hidden);
});

test('longer windows load only on demand, reuse loaded ranges, and keep the previous table on errors',async()=>{
  const calls=[];
  const p=panel(async(date,n)=>{calls.push([date,n]);if(n===60)throw Error("offline");return days(n);});
  assert.equal(calls.length,0);
  await p.click({period:'14'});
  assert.match(p.html(),/ROI 14 วัน/);
  await p.click({period:'7'});
  await p.click({period:'14'});
  await p.click({period:'30'});
  assert.deepEqual(calls,[[end,28],[end,60]]);
  assert.match(p.note(),/offline/);
  assert.match(p.html(),/ROI 14 วัน/);
});

test('an old account response is ignored after panel reset or a newer date request',async()=>{
  let release;
  const p=panel(()=>new Promise(done=>release=done));
  const request=p.click({period:'30'});
  p.reset();
  p.show([],end);
  release(days(60));
  await request;
  assert.doesNotMatch(p.html(),/Gain|Loss/);
  assert.match(p.html(),/ไม่มี SUP/);
});

test('a repeated period click coalesces and a return to the active period cancels older results',async()=>{
  let release,requests=0;
  const p=panel(()=>new Promise(done=>{requests++;release=done;}));
  const request=p.click({period:'30'});
  await p.click({period:'30'});
  assert.equal(requests,1);
  await p.click({period:'7'});
  release(days(60));
  await request;
  assert.match(p.html(),/ROI 7 วัน/);
  assert.equal(p.note(),'');
});

test('legacy data keeps all three dropdowns usable, including unassigned filters, edits and jump to upload',async()=>{
  let open, imports=0;
  const p=panel(()=>assert.fail('grouping should not fetch more days'),{
    onImport:()=>imports++,
    openEditor:args=>{open=args;},
    saveGroups:async(names,patch)=>({groups:new Map(names.map(n=>[n.toLowerCase(),patch])),temporary:false})
  });
  p.show([{date:end,rows:[{name:'old A',adCost:25,shopeeIncome:55},{name:'old B',adCost:100}]}],end);
  for(const field of ['account','team','tag']){
    assert.ok(!p.prop(field).disabled);
    assert.match(p.prop(field).innerHTML,/ยังไม่ระบุ.*2 SUP/);
    assert.match(p.prop(field).innerHTML,/จัดกลุ่ม SUP/);
    p.change(field,{value:':missing'});
  }
  assert.match(p.html(),/old A/);
  assert.match(p.html(),/old B/);
  p.change('team',{value:':edit'});
  assert.equal(open.focus,'team');
  assert.deepEqual(open.names,['old A','old B']);
  assert.equal(p.prop('team').value,':missing');
  await open.onSave(['old A'],{account:'Custom',team:'NEW',tag:'P'});
  assert.match(p.prop('account').innerHTML,/Custom/);
  p.change('team',{value:'NEW'});
  assert.match(p.html(),/old A/);
  assert.doesNotMatch(p.html(),/old B/);
  p.change('team',{value:':import'});
  assert.equal(imports,1);
  assert.equal(p.prop('team').value,'NEW');
  p.change('team',{value:':missing'});
  assert.doesNotMatch(p.html(),/old A/);
  assert.match(p.html(),/old B/);
});

test('empty date window offers upload and a menu command cannot shadow an imported account name',()=>{
  let imports=0;
  const p=panel(null,{onImport:()=>imports++});
  p.show([],end);
  assert.match(p.prop('sources','ip').textContent,/ยังไม่มี SUP/);
  p.change('tag',{value:':import'});
  assert.equal(imports,1);
  p.show([{date:end,rows:[{name:'X',adCost:50,_metaAds:[{account:':import',spend:50}]},{name:'Z',adCost:10}]}],end);
  assert.match(p.prop('account').innerHTML,/value="::import"/);
  p.change('account',{value:'::import'});
  assert.equal(imports,1);
  assert.match(p.html(),/>X /);
  assert.doesNotMatch(p.html(),/>Z /);
});
