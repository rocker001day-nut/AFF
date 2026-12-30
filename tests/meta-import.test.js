const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const meta = require('../app/meta-import');
const html = fs.readFileSync(require.resolve('../index.html'),'utf8');
function extract(name) {
  const start = html.search(new RegExp('^    (?:async )?function '+name+'\\(', 'm'));
  assert.ok(start >= 0,name);
  const tail = html.slice(start);
  return tail.slice(0, tail.search(/\n    (?:async )?function /));
}
const ctx = vm.createContext({});
vm.runInContext(['cellText','parseMoneyCell','normalizeYear','formatDateParts','excelSerialDateToIso',
  'parseOrderDateCell','extractSupFromCampaignName'].map(extract).join('\n'),ctx);
function parse(rows,options={}) {
  return meta.parse(rows,{parseDate:ctx.parseOrderDateCell,parseMoney:ctx.parseMoneyCell,
    extractSup:ctx.extractSupFromCampaignName,...options});
}
const day='2026-12-29';
const header=['Date','Account name','Campaign name','Cost per result','Amount spent (THB)','Link clicks','Impressions'];
const name='1DEC26FBSPCAD-shopwipa26212--- shopee [SWI]';
const row=(owner='A',spend=100,campaign=name)=>[day,owner,campaign,2,spend,20,600];
const parts=(...rows)=>parse([header,...rows]).byDate.get(day);

test('only total spend is selected, even with earlier cost and click columns',()=>{
  const r = parse([['Meta Ads'],header,row()]);
  assert.equal(r.spendLetter,'E');
  assert.equal(r.columns.spend,4);
  assert.equal(r.total,100);
  assert.equal(meta.detectSpendColumn([header]),4);
  assert.deepEqual(r.byDate.get(day),[{account:'A',team:'SWI',campaign:name,campaignId:'',tag:'',
    sup:'shopwipa26212',spend:100,clicks:20,impressions:600,budget:null,status:''}]);
  assert.throws(()=>parse([header,row()],{spendColumn:'D'}),/ต่อหน่วย/);
  assert.throws(()=>parse([header,row()],{spendColumn:'$8'}),/ตัวอักษร/);
  assert.throws(()=>parse([['Date','','Campaign name','Cost','CPC'],row()]),/Amount spent/);
  assert.throws(()=>parse([[...header,'Spend'],row()]),/Amount spent/);
});

test('Thai headings and {P} distinguish team and account without mixing all clicks into CPC',()=>{
  const r = parse([
    ['ชื่อแคมเปญ','จำนวนเงินที่ใช้จ่าย (THB)','วันที่','การคลิก (ทั้งหมด)','การคลิกลิงก์','การแสดงผล','งบประมาณรายวัน (THB)','สถานะแคมเปญ','รหัสบัญชีโฆษณา','ชื่อบัญชีโฆษณา','รหัสแคมเปญ'],
    ['{P} PREFIX_catbank26612 - shopee [sbank]','1,200.40','29/12/2569',900,0,4000,500,'active','110','Team One','223']
  ],{account:'manual'});
  const p = r.byDate.get(day)[0];
  assert.deepEqual(p,{sup:'catbank26612',tag:'P',team:'SBANK',spend:1200.4,account:'110',accountName:'Team One',
    campaign:'{P} PREFIX_catbank26612 - shopee [sbank]',campaignId:'223',clicks:0,impressions:4000,budget:500,status:'active'});
  const old = parse([['Date','','Campaign name','Value','Clicks (all)','Campaign budget','Campaign budget type'],
    [day,'','{P} ABC123 [nut]',37,96,500,'Lifetime']],{spendColumn:'d',account:'manual'});
  const p2=old.byDate.get(day)[0];
  assert.equal(p2.account,'manual');
  assert.equal(p2.sup,'ABC123');
  assert.equal(p2.clicks,null);
  assert.equal(p2.budget,null);
  assert.equal(p2.impressions,null);
});

test('daily summary merges multiple breakdown rows and keeps true campaign budget, incomplete metrics are unknown',()=>{
  const report=parse([[...header,'Campaign budget','Campaign budget type','Campaign delivery'],
    [...row('A',0.1),300,'Daily','paused'],
    [day,'A',name,1,0.2,'—',300,300,'Daily','paused'],
    ['2026-12-27',...row('A',9).slice(1),400,'Daily','paused']]);
  assert.deepEqual([...report.byDate.keys()],['2026-12-27',day]);
  assert.equal(report.total,9.3);
  assert.equal(report.byDate.get(day).length,1);
  const p=report.byDate.get(day)[0];
  assert.deepEqual([p.spend,p.clicks,p.impressions,p.budget,p.status],[0.3,null,900,300,'paused']);
  assert.ok(report.warnings.length);
});

test('empty, invalid and grand-total rows never manufacture a zero correction or a new SUP',()=>{
  const r=parse([header,row(),row('B','—'),row('C','5%'),row('C',150,'Total'),['bad',...row().slice(1)],[]]);
  assert.equal(r.total,100);
  assert.equal(r.skipped,4);
  assert.equal(r.byDate.get(day).length,1);
  assert.throws(()=>parse([['Reporting starts','Reporting ends','Campaign name','Amount spent'],
    ['2026-12-20',day,name,250]]),/หลายวัน/);
  assert.throws(()=>parse([[...header,'Campaign ID'],[...row(),Number.MAX_SAFE_INTEGER+1]]),/ปัดเศษ/);
});

test('two accounts coexist, a repeated report is idempotent, a correction touches only its source',()=>{
  const before=[{name:'ShopWipa26212',adCost:0,shopeeIncome:13,lazadaIncome:5,orders:8,_affiliateImports:[{id:'keep'}]},
    {name:'other',adCost:7}];
  const unchanged=structuredClone(before);
  const first=meta.merge(before,parts(row()));
  const next=meta.merge(first.rows,parts(row('B',60)));
  assert.deepEqual(before,unchanged);
  assert.equal(first.rows[0].adCost,100);
  assert.deepEqual([next.before,next.after,next.matched,next.created,next.changed],[107,167,1,0,1]);
  assert.equal(next.rows[0].adCost,160);
  const retry=meta.merge(next.rows,parts(row('B',60)));
  assert.equal(retry.changed,0);
  assert.deepEqual(retry.rows,next.rows);
  const corrected=meta.merge(next.rows,parts(row('A',0)));
  assert.equal(corrected.rows[0].adCost,60);
  assert.equal(corrected.rows[0]._metaAds.length,2);
  assert.deepEqual(corrected.rows[0]._affiliateImports,[{id:'keep'}]);
  assert.deepEqual(corrected.rows[1],before[1]);
});

test('new campaigns in one account are additive, the same ID cannot silently move to a different SUP',()=>{
  const a=parts(row())[0];
  const b=parts(row('A',60,'ALT_shopwipa26212 - lazada [SWI]'))[0];
  a.campaignId='001';b.campaignId='002';
  const first=meta.merge([], [a,b]);
  assert.equal(first.rows[0].adCost,160);
  assert.equal(first.created,1);
  const correction=meta.merge(first.rows,[{...a,campaign:'renamed',spend:35}]);
  assert.equal(correction.after,95);
  assert.throws(()=>meta.merge(first.rows,[{...a,sup:'changed'}]),/เปลี่ยน SUP/);
});

test('unmapped legacy and manual amounts require explicit replacement, preserving commissions',()=>{
  const old=[{name:'shopwipa26212',adCost:25,shopeeIncome:120}];
  assert.throws(()=>meta.merge(old,parts(row())),/ครบทุกบัญชี/);
  const replaced=meta.merge(old,parts(row()),{mode:'replace'});
  assert.equal(replaced.rows[0].shopeeIncome,120);
  assert.equal(replaced.rows[0].adCost,100);
  assert.ok(replaced.warnings.length);
  replaced.rows[0].adCost=95;
  assert.throws(()=>meta.merge(replaced.rows,parts(row('B'))),/แก้ด้วยมือ/);
  assert.throws(()=>meta.merge([...old,...old],parts(row()),{mode:'replace'}),/ซ้ำหลายแถว/);
});

test('missing-account retries do not double spend, ambiguous account additions are blocked',()=>{
  const r=parse([header,row('')]);
  assert.equal(r.missingAccount,true);
  assert.ok(r.warnings.length);
  const first=meta.merge([],r.byDate.get(day));
  assert.equal(meta.merge(first.rows,parts(row(''))).changed,0);
  assert.throws(()=>meta.merge(first.rows,parts(row('B',30))),/แยกบัญชี/);
  const plain=parse([[day,'',name,55]],{spendColumn:'D',account:'team'});
  assert.equal(plain.byDate.get(day)[0].account,'team');
});

test('campaign rollups, multi-day cells and manually selecting a non-THB column are guarded',()=>{
  const summary=parse([header,row(),row('A',100,'Total for 12 campaigns')]);
  assert.equal(summary.skipped,1);
  assert.equal(summary.total,100);
  assert.throws(()=>parse([header,['2026-12-21 – 2026-12-28',...row().slice(1)]]),/หลายวัน/);
  assert.throws(()=>parse([header,row()],{spendColumn:'G'}),/Amount spent/);
  assert.throws(()=>parse([['Day','','Campaign name','Amount spent (USD)'],row()],{spendColumn:'D'}),/เงินบาท/);
});

test('file account names win over manual label and same-name ID migration does not create a second source',()=>{
  const base=parse([header,row('Store')],{account:'manual'}).byDate.get(day);
  const expanded=parse([[...header,'Account ID','Campaign ID'],[...row('Store',110),'117','224']]).byDate.get(day);
  const first=meta.merge([],base);
  const migrated=meta.merge(first.rows,expanded);
  assert.equal(migrated.after,110);
  assert.equal(migrated.rows[0]._metaAds.length,1);
  const returned=meta.merge(migrated.rows,base);
  assert.equal(returned.after,100);
  const part=returned.rows[0]._metaAds[0];
  assert.deepEqual([part.account,part.accountName,part.campaignId],['117','Store','224']);
});
