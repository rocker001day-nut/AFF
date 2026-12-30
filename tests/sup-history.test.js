const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const history = require('../app/sup-history');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function fn(name) {
  const start = html.search(new RegExp('^ {2,4}(?:async )?function ' + name + '\\(', 'm'));
  assert.notEqual(start, -1);
  const tail = html.slice(start);
  return tail.slice(0, tail.search(/\n {2,4}(?:async )?function /));
}
const env = vm.createContext({});
vm.runInContext(['splitSupName', 'calculate'].map(fn).join('\n'), env);
const options = { splitSupName: env.splitSupName, calculate: env.calculate };
const view = { ownerId: 'a', version: 1, endDate: '2026-12-29', days: [] };
const record = (record_date, ...data) => ({ record_date, data });
const row = (name, shopeeIncome, adCost, lazadaIncome = 0) => ({ name, shopeeIncome, lazadaIncome, adCost });

test('history ends on the selected day and crosses leap days and year boundaries in local date order', () => {
  assert.deepEqual(history.datesEnding('2024-03-01', 3), ['2024-03-01', '2024-02-29', '2024-02-28']);
  assert.deepEqual(history.datesEnding('2027-01-01', 2), ['2027-01-01', '2026-12-31']);
});

test('use original daily rows, including same SUP variants, ad-only days and both platforms', async () => {
  const days = [
    { date: '2026-12-26', rows: [row('SUP1', 0, 0)] },
    { date: '2026-12-27', rows: [row('SUP10', 9000, 1)] },
    { date: '2026-12-28', rows: [row(' sup1 ', 0, 45.25)] },
    { date: '2026-12-29', rows: [row('SUP1 | First', 100, 40, 20), row('sup1 | Second', 11, 1),
        row('SUP1-AS', 700, 2), { ...row('SUP1', 1000, 0), platform: 'Live สด' }] }
  ];
  const original = structuredClone(days);
  const source = history.createSource({ ...options, readRange: () => assert.fail('already loaded') });
  const result = await source.load({ ...view, days }, 'Sup1', 4);
  assert.deepEqual(result.map(d => d.amount), [90, -45.25, null, 0]);
  assert.deepEqual(result.map(d => d.cost), [41, 45.25, null, 0]);
  assert.deepEqual(result.map(d => d.roi), [90 / 41, -1, null, null]);
  assert.deepEqual(days, original);
});

test('daily ROI uses all unrounded commission and costs and never averages row percentages', async () => {
  const source = history.createSource({ ...options, readRange: async () => [
    record('2026-12-29', row('abc', 40, 20), row('ABC', 65, 80), row('ABC', 0, 0, 5)),
    record('2026-12-28', row('abc', 80.004, 80)),
    record('2026-12-27', row('abc', 0, 90, 90)),
    record('2026-12-26', row('abc', 200, 0))
  ] });
  const days = await source.load(view, 'abc', 5);
  assert.equal(days[0].roi, 0.1);
  assert.ok(Math.abs(days[1].roi - 0.00005) < 1e-12);
  assert.deepEqual(days.slice(2).map(d => d.roi), [0, null, null]);
});

test('format signed baht, round once at the daily total, distinguish zero from no data and failed reads', async () => {
  const source = history.createSource({ ...options, readRange: async () => [
    record(view.endDate, row('Example', 0.004, 0), row('example', 0.004, 0))
  ] });
  const [day] = await source.load(view, 'Example', 1);
  assert.deepEqual(history.display(day.amount), ['gain', 'กำไร', '+฿0.01']);
  assert.deepEqual(history.display(-1234.565), ['loss', 'ขาดทุน', '-฿1,234.57']);
  assert.deepEqual(history.display(0.1 + 0.2 - 0.3), ['even', 'เท่าทุน', '฿0.00']);
  assert.deepEqual(history.display(-0.0001), ['even', 'เท่าทุน', '฿0.00']);
  assert.deepEqual(history.display(null), ['missing', 'ไม่มีรายการ', '—']);
  assert.deepEqual(history.display(undefined), ['unknown', 'โหลดไม่ได้', '—']);
});

test('coalesce different SUPs, extend only missing dates and isolate user, edit and refresh caches', async () => {
  const calls = [];
  const source = history.createSource({ ...options, readRange: async (start, end, owner) => {
    calls.push([start, end, owner]);
    return [record(end, row('ABC', owner === 'a' ? 50 : 90, 10), row('def', 15, 35))];
  } });
  const chosen = { ...view, days: [{ date: view.endDate, rows: [row('abc', 1, 2)] }] };
  const [a, b] = await Promise.all([source.load(chosen, 'abc', 7), source.load(chosen, 'DEF', 7)]);
  assert.deepEqual([a[0].amount, a[1].amount, b[0].amount, b[1].amount], [-1, 40, null, -20]);
  await source.load(chosen, 'ABC', 14);
  await source.load(chosen, 'DEF', 30);
  await source.load(chosen, 'abc', 7);
  assert.deepEqual(calls, [
    ['2026-12-23', '2026-12-28', 'a'], ['2026-12-16', '2026-12-22', 'a'],
    ['2026-11-30', '2026-12-15', 'a']
  ]);
  const other = { ...view, ownerId: 'b' };
  assert.equal((await source.load(other, 'abc', 7))[0].amount, 80);
  await source.load({ ...other, version: 2 }, 'abc', 7);
  source.clear();
  await source.load({ ...other, version: 2 }, 'abc', 7);
  assert.equal(calls.length, 6);
});

test('failed reads never become break-even or erase the visible day and can be retried', async () => {
  let reads = 0;
  const source = history.createSource({ ...options, readRange: async (_start, end) => {
    if (++reads === 1) throw Error('offline');
    return [record(end, row('ABC', 50, 20))];
  } });
  const chosen = { ...view, days: [{ date: view.endDate, rows: [row('ABC', 1, 2)] }] };
  const incomplete = await source.load(chosen, 'abc', 2);
  assert.deepEqual(incomplete.map(d => d.amount), [-1, undefined]);
  assert.deepEqual(incomplete.map(d => d.cost), [2, undefined]);
  const retry = await source.load(chosen, 'abc', 2);
  assert.deepEqual(retry.map(d => d.amount), [-1, 30]);
  assert.deepEqual(retry.map(d => d.cost), [2, 20]);
});

test('read-only history uses the latest cloud record, then pending edits and deletions, with no disk writes', async () => {
  const query = {
    select() { return this; }, eq(key, owner) { assert.deepEqual([key, owner], ['user_id', 'a']); return this; },
    gte() { return this; }, lte() { return this; }, order() { return this; }, range() { return this; },
    then(resolve) { resolve({ data: [
      record('2026-12-27', row('X', 80, 45)), record('2026-12-27', row('X', 500, 45)),
      record('2026-12-28', row('X', 200, 45)), record('2026-12-29', row('X', 100, 45))
    ] }); }
  };
  const ctx = vm.createContext({
    currentUser: { id: 'a' }, supabaseClient: { from: () => query },
    AffCampaignRead: require('../app/campaign-read'), campaignViewStore: { get: async () => null },
    campaignSync: { version: () => 1, list: () => [
      { date: '2026-12-28', rows: [] }, { date: '2026-12-29', rows: [row('X', 10, 45)] }
    ] },
    cacheVerifiedCampaignRows() { assert.fail('history must not persist anything'); }
  });
  vm.runInContext(fn('assertCampaignOwner') + '\n' + fn('eachDateInRange') + '\n' + fn('fetchCampaignRecordsRange'), ctx);
  const source = history.createSource({ ...options, readRange: (start, end) => ctx.fetchCampaignRecordsRange(start, end, false) });
  assert.deepEqual((await source.load(view, 'x', 3)).map(d => d.amount), [-35, null, 35]);
});

function ui(readRange) {
  function element() {
    const handlers = {};
    return {
      children: [], attrs: {}, style: {}, isConnected: true, dataset: {},
      addEventListener(type, handler) { handlers[type] = handler; },
      emit(type, event = {}) { handlers[type]({ target: this, ...event }); },
      replaceChildren(...children) { this.children = children; },
      append(...children) { this.children.push(...children); },
      setAttribute(key, value) { this.attrs[key] = value; },
      contains(item) { return this === item || this.children.some(child => child.contains(item)); },
      focus() { this.focused = true; },
      closest() { return null; }
    };
  }
  const timers = new Set();
  const clock = () => { for (const fn of [...timers]) { timers.delete(fn); fn(); } };
  const document = { ...element(), createElement: element };
  const window = { ...element(), innerWidth: 1280, innerHeight: 720 };
  const box = vm.createContext({
    document, window, setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app/sup-history.js'), 'utf8'), box);
  const rowsEl = element(), panel = element(), name = element(), list = element(), notice = element(), close = element();
  const summary = element();
  const counters = ['active', 'gain', 'loss'].map(historyCount => ({ ...element(), dataset: { historyCount } }));
  summary.append(...counters);
  list.parentElement = element();
  const periods = ['7', '14', '30'].map(days => ({ ...element(), dataset: { days } }));
  panel.append(close, summary, list, ...periods);
  Object.assign(panel, { hidden: true, offsetWidth: 470, offsetHeight: 500,
    querySelector: selector => ({
      '#historyName': name, '.history-list': list, '.history-notice': notice, '.history-summary': summary, '[data-history-close]': close
    })[selector],
    querySelectorAll: selector => selector === '[data-history-count]' ? counters : periods
  });
  function makeRow(value) {
    const anchor = element(), button = element(), input = element();
    input.value = value;
    anchor.parentElement = { getBoundingClientRect: () => ({ top: 600, bottom: 640, left: 200, right: 480 }) };
    anchor.querySelector = selector => selector === '[data-sup-id]' ? input : button;
    input.closest = () => anchor;
    button.closest = selector => selector === '[data-sup-history]' ? button : anchor;
    anchor.append(button, input);
    return { button, input, anchor };
  }
  const current = { ...view };
  const controller = box.AffSupHistory.bind({ ...options, readRange, rowsEl, panel, getView: () => current });
  return { controller, current, document, window, panel, list, name, periods, rowsEl, close, clock, summary, notice,
    counts: () => counters.map(c => c.textContent),
    first: makeRow('ONE'), second: makeRow('TWO') };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('summary follows the selected period, counts each SUP once per day and reuses the daily reads', async () => {
  const dates = history.datesEnding(view.endDate, 30);
  const data = [-56.98, -40.79, 85.12, -195.70, -192.89, -104.97, 18.83]
    .map((net, i) => record(dates[i], row('one', 200 + net, 200), row('two', 90, 40)));
  data.push(record(dates[7], row('one', 55, 45), row('ONE', 0, 9)),
    record(dates[8], row('one', 50.004, 50)),
    record(dates[9], row('one', 0, 0)),
    record(dates[14], row('one', 0, 10)));
  let reads = 0;
  const h = ui(async (start, end) => {
    reads++;
    return data.filter(d => d.record_date >= start && d.record_date <= end);
  });
  h.rowsEl.emit('click', { target: h.first.button });
  await settle();
  assert.equal(h.summary.hidden, false);
  assert.deepEqual(h.counts(), ['7', '2', '5']);
  h.periods[1].emit('click');
  assert.deepEqual(h.counts(), ['—', '—', '—']);
  await settle();
  assert.deepEqual(h.counts(), ['9', '3', '5']);
  assert.match(h.notice.textContent, /เท่าทุน 1 วัน/);
  h.periods[2].emit('click');
  await settle();
  assert.deepEqual(h.counts(), ['10', '3', '6']);
  h.periods[0].emit('click');
  await settle();
  assert.deepEqual(h.counts(), ['7', '2', '5']);
  h.rowsEl.emit('click', { target: h.second.button });
  await settle();
  assert.deepEqual(h.counts(), ['7', '7', '0']);
  h.close.emit('click');
  assert.equal(h.summary.hidden, true);
  assert.deepEqual(h.counts(), ['—', '—', '—']);
  assert.equal(reads, 3);
});

test('summary distinguishes missing, unavailable, commission-only, break-even, and zero-spend placeholder dates', async () => {
  const h = ui(async () => { throw Error('offline'); });
  h.rowsEl.emit('click', { target: h.first.button });
  await settle();
  assert.deepEqual(h.counts(), ['—', '—', '—']);
  assert.match(h.notice.textContent, /โหลดยอดไม่ครบ/);
  h.current.days = [
    { date: '2026-12-29', rows: [row('ONE', 0, 0)] },
    { date: '2026-12-28', rows: [row('one', 0, 25)] },
    { date: '2026-12-27', rows: [row('one', 50, 0)] },
    { date: '2026-12-26', rows: [row('one', 49.996, 50)] },
    { date: '2026-12-25', rows: [] }
  ];
  h.periods[0].emit('click');
  await settle();
  assert.deepEqual(h.counts(), ['2', '1', '1']);
  assert.match(h.notice.textContent, /โหลดยอดไม่ครบ/);
  assert.match(h.notice.textContent, /เท่าทุน 1 วัน/);
  assert.match(h.notice.textContent, /ไม่มีค่าแอด 1 วัน/);
});

test('hover preview skips pass-throughs, pins on tap, switches days and closes on Escape', async () => {
  const h = ui(async () => [record(view.endDate, row('one', 11, 1))]);
  const hover = { target: h.first.input, pointerType: 'mouse' };
  h.rowsEl.emit('pointerover', hover);
  h.rowsEl.emit('pointerout', hover);
  h.clock();
  assert.equal(h.panel.hidden, true);
  h.rowsEl.emit('pointerover', hover);
  h.clock();
  await settle();
  assert.equal(h.panel.hidden, false);
  assert.equal(h.name.textContent, 'ONE');
  assert.equal(h.list.children.length, 7);
  assert.equal(h.list.children[0].className, 'gain');
  assert.equal(h.list.children[0].children[2].textContent, '฿1.00');
  assert.equal(h.list.children[0].children[3].textContent, '+฿10.00');
  assert.equal(h.list.children[0].children[4].textContent, '+1,000.00%');
  assert.equal(h.panel.style.top, '210px');
  h.rowsEl.emit('click', { target: h.first.button });
  h.rowsEl.emit('pointerout', hover);
  h.clock();
  assert.equal(h.panel.hidden, false);
  h.periods[2].emit('click');
  await settle();
  assert.equal(h.list.children.length, 30);
  assert.equal(h.periods[2].attrs['aria-pressed'], 'true');
  h.document.emit('keydown', { key: 'Escape' });
  assert.equal(h.panel.hidden, true);
  assert.equal(h.first.button.focused, true);
  assert.equal(h.first.button.attrs['aria-expanded'], 'false');
});

test('slow reads cannot replace the next SUP or reveal results after changing accounts', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const h = ui(() => pending);
  h.window.innerWidth = 390;
  h.window.innerHeight = 600;
  h.rowsEl.emit('click', { target: h.first.button });
  h.rowsEl.emit('click', { target: h.second.button });
  resolve([record(view.endDate, row('one', 11, 1), row('two', 2, 10))]);
  await settle();
  assert.equal(h.name.textContent, 'TWO');
  assert.deepEqual(h.counts(), ['1', '0', '1']);
  assert.equal(h.list.children[0].className, 'loss');
  assert.equal(h.list.children[0].children[2].textContent, '฿10.00');
  assert.equal(h.list.children[0].children[3].textContent, '-฿8.00');
  assert.equal(h.list.children[0].children[4].textContent, '-80.00%');
  assert.equal(h.first.button.attrs['aria-expanded'], 'false');
  h.periods[1].emit('click');
  h.current.ownerId = 'b';
  await settle();
  assert.equal(h.panel.hidden, true);
  assert.equal(h.list.children.length, 0);
  assert.equal(h.name.textContent, '');
});

test('daily ad costs are per SUP and day, not campaign budgets or the period total', async () => {
  const h = ui(async () => [
    record('2026-12-29', {...row('ONE', 450, 100.25), _metaAds: [{spend:100.25,budget:999}]},
      row('one', 0, 128.20), row('TWO', 0, 1500)),
    record('2026-12-28', row('one', 0, 1200.004), row('ONE', 0, 0.004))
  ]);
  assert.match(html, /<span>สถานะ<\/span><span>ค่าแอด<\/span><span>ยอดสุทธิ<\/span><span>ROI<\/span>/);
  h.rowsEl.emit('click', { target: h.first.button });
  await settle();
  const [today, yesterday] = h.list.children;
  assert.equal(today.children.length, 5);
  assert.equal(today.children[2].className, 'history-cost');
  assert.equal(today.children[2].attrs['aria-label'], 'ค่าแอด ฿228.45');
  assert.equal(today.children[3].textContent, '+฿221.55');
  assert.equal(yesterday.children[2].textContent, '฿1,200.01');
  assert.equal(yesterday.children[3].textContent, '-฿1,200.01');
  assert.equal(yesterday.children[4].textContent, '-100.00%');
});

test('daily cost and ROI distinguish zero return, no spend, ad-only and missing days', async () => {
  const h = ui(async () => [
    record('2026-12-29', row('one', 100, 100)),
    record('2026-12-28', row('one', 50, 0)),
    record('2026-12-27', row('one', 0, 50)),
    record('2026-12-26', row('one', 200.5, 75))
  ]);
  h.rowsEl.emit('click', { target: h.first.button });
  await settle();
  const rates = h.list.children.map(item => item.children[4]);
  assert.deepEqual(h.list.children.map(item => item.children[2].textContent), ['฿100.00', '฿0.00', '฿50.00', '฿75.00', '—', '—', '—']);
  assert.deepEqual(rates.map(rate => rate.textContent), ['0.00%', '—', '-100.00%', '+167.33%', '—', '—', '—']);
  assert.match(rates[1].title, /ไม่มีค่าแอด/);
  assert.equal(rates[4].title, undefined);
  assert.equal(h.list.children[1].children[3].textContent, '+฿50.00');
  assert.equal(rates[3].attrs['aria-label'], 'ROI +167.33%');
});

test('guest history reads only local days and signed-in history requests only the active owner', async () => {
  const start = html.indexOf('const supHistory = AffSupHistory.bind(');
  const ctx = vm.createContext({
    rowsEl: {}, document: { getElementById: () => ({}) }, AffDashboardVisuals: options,
    calculate: options.calculate, AffSupHistory: { bind: config => config },
    currentUser: null, loadedCampaignView: { ...view, ownerId: null }, campaignUploadActive: false,
    dashboardPageEl: { hidden: false }, currentChartRowsByDate: [], campaignViewReadFailed: false,
    campaignSync: { version: () => 0 }, readDailyStore: () => ({ [view.endDate]: [row('x', 1, 4)] }),
    fetchCampaignRecordsRange: async (first, last, cacheView) => {
      assert.equal(cacheView, false);
      return [record(last, row('x', 99, 9))];
    }
  });
  vm.runInContext(fn('assertCampaignOwner') + '\n' + fn('eachDateInRange') + '\n' +
    html.slice(start, html.indexOf('AffCampaignRanking.bind(', start)) + '\nthis.config = supHistory;', ctx);
  const source = history.createSource(ctx.config);
  assert.equal((await source.load(ctx.config.getView(), 'x', 1))[0].amount, -3);
  ctx.currentUser = { id: 'a' };
  assert.equal(ctx.config.getView(), null);
  ctx.loadedCampaignView = view;
  assert.equal((await source.load(ctx.config.getView(), 'x', 1))[0].amount, 90);
});
