const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ranking = require('../app/campaign-ranking');
const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');

function dashboard(data, state = ranking.lossPreset(), search = '', mode = 'all') {
  const names = ['rowMatchesViewMode', 'rowForViewMode', 'calculate', 'statusRank', 'liveFirstRank',
    'sortableRowValue', 'matchesCampaignFilters', 'applyTableSort', 'applySearchFilter', 'viewModeLabel',
    'keepLiveFirst', 'reorderTableRows'];
  const rows = data.map((row, i) => ({
    row: { platform:'Shopee', name:String(i), shopeeIncome:0, lazadaIncome:0, orders:1, ...row },
    _originalOrder:i, cell:{dataset:{}}, querySelector(){return this.cell;}
  }));
  const [first, ...more] = state.rules;
  const env = vm.createContext({
    AffCampaignRanking:ranking, tableSort:{...first,more,scope:state.scope,limit:state.limit,method:state.method},
    currentViewMode:mode, searchQuery:search, isLiveRow:r=>r.platform==='Live สด',
    platformFromRow:r=>r.platform, getRowsFromDom:()=>rows.map(t=>t.row),
    rowsEl:{querySelectorAll:()=>[...rows], appendChild(t){rows.splice(rows.indexOf(t),1);rows.push(t);}},
    document:{querySelector:()=>({dataset:{sortLabel:'ROI'}}),getElementById:()=>({})},
    updateCampaignTotalsRow(){}
  });
  const code = names.map(name => {
    const start=html.indexOf('    function '+name+'(');
    assert.ok(start>=0,name);
    return html.slice(start,html.indexOf('\n    }',start)+6);
  }).join('\n');
  vm.runInContext(code,env);
  const refresh = () => {
    env.reorderTableRows();
    env.applySearchFilter();
    return rows.filter(t=>!t.hidden);
  };
  return {refresh,env,rows};
}

const amounts = [
  {name:'A', adCost:10000, shopeeIncome:9000}, // -1000, -10%
  {name:'B', adCost:1000, shopeeIncome:200},   // -800, -80%
  {name:'C', adCost:10},                      // -10, -100%
  {name:'D', adCost:200, shopeeIncome:100},   // -100, -50%
  {name:'E', adCost:10, shopeeIncome:11}, {name:'F',adCost:0},
  {name:'Live สด',platform:'Live สด',adCost:50000}
];

test('combined loss + ROI ranks are both decisive; no Live, gains or zero spend',()=>{
  const h=dashboard(amounts);
  const original=h.rows[1];
  const shown=h.refresh();
  assert.equal(shown[0], original);
  assert.equal(shown[0].cell.dataset.ranking, 'ขาดทุน #2 · ROI #2');
  assert.deepEqual(shown.map(t=>t.row.name),['B','A','C','D']);
  h.env.tableSort.limit=2;
  assert.deepEqual(h.refresh().map(t=>t.row.name),['B']);
  h.env.searchQuery='C';
  assert.equal(h.refresh()[0].cell.dataset.ranking, 'ขาดทุน #1 · ROI #1');
  h.env.searchQuery='';
  h.env.tableSort={ key:'',direction:'desc',scope:'all',method:'priority' };
  assert.deepEqual(h.refresh().map(t=>t.row.name),['Live สด','A','B','C','D','E','F']);
  assert.ok(h.rows.every(t=>!t.cell.dataset.ranking));
});

test('priority and rank differ: break equal loss with lower ROI, respect search and mode',()=>{
  const data=[...amounts,{name:'G',adCost:1000,lazadaIncome:0},{name:'H',adCost:1100,lazadaIncome:100}];
  const h=dashboard(data,{...ranking.lossPreset(),method:'priority'});
  assert.deepEqual(h.refresh().slice(0,4).map(t=>t.row.name),['Live สด','G','H','A']);
  h.env.currentViewMode='lazada';
  assert.deepEqual(h.refresh().map(t=>t.row.name),['H']);
  h.env.searchQuery='G';
  assert.equal(h.refresh().length,0);
});

test('equal values share an ordinal rank, including tied cutoff, while new criteria reverse independently',()=>{
  const rules=ranking.lossPreset().rules;
  const values=[[-1,-100],[-1,-100],[-2,-20]].map(values=>({values}));
  ranking.rank(values,rules);
  assert.deepEqual(values.map(v=>v.ranks),[[2,1],[2,1],[1,3]]);
  const three=ranking.headerRules(rules,'orders',true);
  assert.deepEqual(ranking.headerRules(three,'roi',true).map(r=>r.direction),['asc','desc','desc']);
  assert.equal(ranking.headerRules(three,'profit',false).length,1);
  assert.equal(ranking.eligible({totalCost:0},{orders:1},rules),false);
  assert.equal(ranking.eligible({totalCost:12},{orders:0},[{key:'cpa'}]),false);
});
