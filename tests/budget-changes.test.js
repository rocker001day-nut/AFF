const test = require('node:test');
const assert = require('node:assert/strict');
const { compare } = require('../app/budget-changes');
const { analyze } = require('../app/sup-insights');

const history = () => Array.from({length:15},(_,i)=>({
  date:new Date(Date.UTC(2026,11,10+i)).toISOString().slice(0,10),
  budget:i<7?100:150,profit:i===7?999:i<7?-3:5
}));

test('compare both windows excluding the day of change without mutating the daily reports',()=>{
  const days=history().reverse();
  assert.deepEqual(compare(days),[{date:'2026-12-17',before:100,after:150,
    before3:-9,after3:15,before7:-21,after7:35}]);
  assert.equal(days[0].date,'2026-12-24');
});

test('partial, ambiguous, missing, mixed or unstable windows yield no partial profit',()=>{
  for(const change of [{budget:null},{ambiguous:true},{absent:['Shopee']},{profit:null},
    {missing:true},{incomplete:true},{budgetScope:'other'},{budgetSplit:'changed'},{budget:120}]){
    const days=history();
    Object.assign(days[12],change);
    const [r]=compare(days);
    assert.equal(r.before7,-21);
    assert.equal(r.after3,15);
    assert.equal(r.after7,null);
  }
  const days=history();
  days.splice(9,1);
  assert.equal(compare(days)[0].after3,null);
  assert.equal(compare(history().slice(5,10))[0].before3,null);
});

test('an unknown gap or change of campaign is not evidence of a budget edit',()=>{
  const days=history();
  days.splice(7,1);
  assert.deepEqual(compare(days),[]);
  for(const change of [{budget:null},{budgetScope:'switch'},{ambiguous:true}]){
    const data=history();
    Object.assign(data[7],change);
    assert.deepEqual(compare(data),[]);
  }
});

test('SUP analysis compares only budgets of the same active campaigns in the selected interval',()=>{
  const days=history().map(({date,profit,budget})=>({date,rows:[{name:'SUP1',adCost:20,shopeeIncome:20+profit,
    _metaAds:[{account:'a',campaignId:'12',status:'active',budget,spend:20}]}]}));
  const opts={endDate:'2026-12-24',window:14};
  assert.deepEqual(analyze(days,opts).items[0].budgetChanges,compare(history()));
  assert.deepEqual(analyze(days,{...opts,window:7}).items[0].budgetChanges,[]);
  days[7].rows[0]._metaAds[0].campaignId='13';
  assert.deepEqual(analyze(days,opts).items[0].budgetChanges,[]);
});
