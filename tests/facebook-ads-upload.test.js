const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');

function extract(name) {
  const start = html.search(new RegExp('^    (?:async )?function ' + name + '\\(', 'm'));
  assert.ok(start >= 0, name + ' exists');
  const next = html.slice(start + 1).search(/^    (?:async )?function /m);
  return html.slice(start, next < 0 ? html.length : start + 1 + next);
}

function setup(values = {}) {
  const context = vm.createContext({
    AffMetaImport:require('../app/meta-import'),AffMetaReview:require('../app/meta-review'),
    activeCampaignImportOwner:'a',assertCampaignOwner:o=>assert.equal(o,'a'),...values
  });
  vm.runInContext([
    'columnLettersToIndex', 'cellText', 'parseMoneyCell', 'normalizeYear',
    'formatDateParts', 'excelSerialDateToIso', 'parseOrderDateCell',
    'extractSupFromCampaignName','campaignDataFingerprint','normalizeCampaignRow',
    'readMetaImportDays','importFacebookAdsFile'
  ].map(extract).join('\n'), context);
  context.parse = (rows,spendColumn) => context.AffMetaImport.parse(rows,{spendColumn,
    parseDate:context.parseOrderDateCell,parseMoney:context.parseMoneyCell,extractSup:context.extractSupFromCampaignName});
  return context;
}

const hyphen = '1DEC26FBSPCAD-shopwipa26212---  shopee  [SWI]';
const underscore = '1DEC26FBSPCAD_catbank26612  -  shopee  [SBANK]';
const header = ['Date', '', 'Campaign name', 'Amount spent'];
const row = (name, spend, date = '2026-12-08') => [date, '', name, spend];

test('extracts SUP from both prefix separators and excludes campaign labels', () => {
  const ctx = setup();
  for (const [input, expected] of [
    [hyphen, 'shopwipa26212'],
    [underscore, 'catbank26612'],
    ['PREFIX-shop_wipa26212---shopee[SWI]', 'shop_wipa26212'],
    ['PREFIX_shop_wipa26212 - shopee [SWI]', 'shop_wipa26212'],
    ['shopwipa26212 - shopee [SWI]', 'shopwipa26212'],
    ['shopwipa26212---shopee[SWI]', 'shopwipa26212'],
    ['shopwipa26212', 'shopwipa26212'],
    ['PREFIX-catbank26612[SBANK]', 'catbank26612'],
    ['PREFIX - shopwipa26212 - Lazada [SWI]', 'shopwipa26212'],
    ['PREFIX_shopwipa26212 - หมายเหตุ', 'shopwipa26212'],
    ['PREFIX_shopwipa26212---', 'shopwipa26212'],
    ['PREFIX-shopwipa26212', 'shopwipa26212'],
    ['', ''],
    [null, '']
  ]) assert.equal(ctx.extractSupFromCampaignName(input), expected, String(input));
});

test('mixed campaign formats combine spend under the same SUP', () => {
  const ctx = setup();
  const result = ctx.parse([
    header, row(hyphen, 40.25),
    row('1DEC26FBSPCAD_shopwipa26212 - shopee [SWI]', 9.75),
    row(underscore, 20), row('', 999), row(hyphen, 0)
  ], '');
  const parts = result.byDate.get('2026-12-08');
  const groups = ctx.AffMetaImport.merge([],parts).rows;
  assert.equal(groups.length, 2);
  assert.equal(groups[0].name, 'shopwipa26212');
  assert.equal(groups[0].adCost, 50);
  assert.equal(groups[0]._metaAds.filter(p=>p.spend>0).length, 2);
  assert.equal(groups[1].name, 'catbank26612');
  assert.equal(groups[1].adCost, 20);
  assert.equal(groups.reduce((total, group) => total + group.adCost, 0), 70);
});

test('daily grouping retains dates, totals and invalid-date handling', () => {
  const ctx = setup();
  const {byDate,skipped} = ctx.parse([
    header, row(hyphen, 40.25),
    row('1DEC26FBSPCAD_shopwipa26212 - shopee [SWI]', 9.75),
    row(underscore, 20), row(hyphen, 7.5, '2026-12-09'),
    row(hyphen, 999, 'invalid')
  ], 'D');
  const groupsByDate = new Map([...byDate].map(([date,parts])=>[date,ctx.AffMetaImport.merge([],parts).rows]));
  assert.equal(groupsByDate.size, 2);
  assert.equal(groupsByDate.get('2026-12-08').find(g => g.name === 'shopwipa26212').adCost, 50);
  assert.equal(groupsByDate.get('2026-12-08').find(g => g.name === 'catbank26612').adCost, 20);
  assert.equal(groupsByDate.get('2026-12-09')[0].adCost, 7.5);
  assert.equal(skipped, 1);
});

test('upload matches existing affiliate SUPs and retry does not double spend', async () => {
  let saved = [
    {name: 'shopwipa26212', adCost: 10, shopeeIncome: 100, lazadaIncome: 5},
    {name: 'catbank26612', adCost: 10, shopeeIncome: 70, lazadaIncome: 0}
  ];
  const file = {};
  const ctx = setup({
    pendingCampaignFile:()=>file,
    AffMetaReview:{...require('../app/meta-review'),show:async (dialog,{plans})=>plans.merge.error?'replace':'merge'},
    readUploadRows: async () => [header, row(hyphen, 50), row(underscore, 20)],
    document: {getElementById: () => ({value: ''})},
    fetchCampaignRecordsRange: async date => [{record_date:date,data:saved}],
    saveRowsForImportDate: async (date, rows) => {saved = rows;},
    showImportedDateView() {}, loadCurrentView: async () => {},
    dateRangeLabel: dates => dates.join(','), money: String
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await ctx.importFacebookAdsFile(file, {});
    assert.equal(result.totalAds, 70);
    assert.equal(result.totalSupGroups, 2);
    assert.equal(saved.length, 2);
    assert.equal(saved[0].name, 'shopwipa26212');
    assert.equal(saved[0].adCost, 50);
    assert.equal(saved[0].shopeeIncome, 100);
    assert.equal(saved[0].lazadaIncome, 5);
    assert.equal(saved[1].name, 'catbank26612');
    assert.equal(saved[1].adCost, 20);
    assert.equal(saved[1].shopeeIncome, 70);
  }
});
