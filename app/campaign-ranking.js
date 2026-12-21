// The order is a view of the table. No ranking data goes into campaign records.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AffCampaignRanking = api;
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';

  const lossPreset = () => ({
    method: 'rank', scope: 'loss', limit: 0,
    rules: [{ key: 'profit', direction: 'asc' }, { key: 'roi', direction: 'asc' }]
  });
  const blank = () => ({ method: 'priority', scope: 'all', limit: 0, rules: [] });
  const defaultRule = key => ({ key, direction: key === 'status' ? 'asc' : 'desc' });

  function eligible(result, row, rules) {
    return rules.every(({ key }) => {
      if (key === 'roi' || key === 'roas') return result.totalCost > 0;
      if (key === 'cpa') return row.orders > 0;
      return true;
    });
  }

  // Competition ranks: 1, 1, 3. Equal values share the same rank, including at the cutoff.
  // Rank only the matching SUPs, before applying the optional per-metric cutoff.
  function rank(items, rules) {
    for (const item of items) {
      item.ranks = [];
      item.score = 0;
    }
    rules.forEach(({ direction }, col) => {
      const sign = direction === 'asc' ? 1 : -1;
      const sorted = items.slice().sort((a, b) => sign * (a.values[col] - b.values[col]));
      let position = 0;
      sorted.forEach((item, i) => {
        if (!i || item.values[col] !== sorted[i - 1].values[col]) position = i + 1;
        item.ranks.push(position);
        item.score += position;
      });
    });
  }

  function headerRules(rules, key, multi) {
    const i = rules.findIndex(rule => rule.key === key);
    const newRule = i < 0 ? defaultRule(key)
      : { key, direction: rules[i].direction === 'asc' ? 'desc' : 'asc' };
    if (!multi) return [newRule];
    if (i < 0) return [...rules, newRule];
    return rules.map(rule => rule.key === key ? newRule : rule);
  }

  function bind(onChange) {
    const byId = id => document.getElementById(id);
    const panel = byId('sortPanel');
    const open = byId('sortOptions');
    const preset = byId('sortLossRoi');
    const clear = byId('sortClear');
    const rulesEl = byId('sortRules');
    const add = byId('sortAdd');
    const method = byId('sortMethod');
    const scope = byId('sortScope');
    const limit = byId('sortLimit');
    const note = byId('sortNote');
    const again = byId('sortAgain');
    const headers = [...document.querySelectorAll('[data-sort-key]')];
    const labels = new Map(headers.map(b => [b.dataset.sortKey, b.dataset.sortLabel]));
    let state = blank();

    function directionLabel(key, direction) {
      if (key === 'status') return direction === 'asc' ? 'คุ้มก่อน' : 'ขาดทุนก่อน';
      if (key === 'profit') return direction === 'asc' ? 'ขาดทุนสูงสุดก่อน' : 'กำไรสูงสุดก่อน';
      return direction === 'asc' ? 'ต่ำสุดก่อน' : 'สูงสุดก่อน';
    }

    function selectFor(entries, current, label, change) {
      const el = document.createElement('select');
      el.setAttribute('aria-label', label);
      for (const [value, text] of entries) el.add(new Option(text, value));
      el.value = current;
      el.addEventListener('change', () => change(el.value));
      return el;
    }

    function ruleButton(icon, label, click) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'sort-icon';
      el.textContent = icon;
      el.title = label;
      el.setAttribute('aria-label', label);
      el.addEventListener('click', click);
      return el;
    }

    function render() {
      const { rules } = state;
      const used = new Set(rules.map(r => r.key));
      const available = [...labels].filter(([key]) => !used.has(key));
      const ranking = state.method === 'rank';
      const active = rules.length > 0 || state.scope !== 'all';
      method.value = state.method;
      scope.value = state.scope;
      limit.value = String(state.limit);
      byId('sortLimitLabel').hidden = !ranking;
      preset.setAttribute('aria-pressed', String(ranking && state.scope === 'loss'
        && rules.length === 2 && ['profit','roi'].every((k,i) => rules[i].key === k && rules[i].direction === 'asc')));
      open.textContent = 'เรียงหลายค่า' + (rules.length ? ' (' + rules.length + ')' : '') + (panel.hidden ? ' ▾' : ' ▴');
      open.setAttribute('aria-expanded', String(!panel.hidden));
      clear.hidden = !active;
      rulesEl.replaceChildren();
      rules.forEach(({ key, direction }, i) => {
        const row = document.createElement('div');
        row.className = 'sort-rule';
        const badge = document.createElement('span');
        badge.textContent = String(i + 1);
        row.append(badge);
        row.append(selectFor([[key, labels.get(key)], ...available], key, 'ค่าอันดับที่ ' + (i + 1), value => {
          rules[i] = defaultRule(value);
          apply(i, 0);
        }));
        row.append(selectFor(['asc', 'desc'].map(dir => [dir, directionLabel(key, dir)]),
          direction, 'ทิศทาง ' + labels.get(key), value => {
            rules[i].direction = value;
            apply(i, 1);
          }));
        const up = ruleButton('↑', 'เลื่อน ' + labels.get(key) + ' ขึ้น', () => {
          if (!i) return;
          [rules[i - 1], rules[i]] = [rules[i], rules[i - 1]];
          apply(i - 1, 0);
        });
        up.disabled = !i;
        row.append(up, ruleButton('×', 'เอา ' + labels.get(key) + ' ออก', () => {
          rules.splice(i, 1);
          apply(Math.min(i, rules.length - 1), 0);
        }));
        rulesEl.append(row);
      });
      add.replaceChildren(new Option('+ เพิ่มเกณฑ์', ''));
      for (const [key, label] of available) add.add(new Option(label, key));
      add.hidden = available.length === 0;
      for (const button of headers) {
        const key = button.dataset.sortKey;
        const index = rules.findIndex(rule => rule.key === key);
        const label = labels.get(key);
        button.classList.toggle('active', index >= 0);
        if (index < 0) {
          button.textContent = label + ' ↕';
        } else {
          const dir = rules[index].direction;
          button.textContent = rules.length === 1 ? label + ' ' + directionLabel(key, dir)
            : (index + 1) + '· ' + label + (dir === 'asc' ? ' ↑' : ' ↓');
        }
        button.title = panel.hidden && rules.length < 2 ? 'คลิกเพื่อเรียง · Shift + คลิกเพื่อเพิ่มเกณฑ์'
          : 'คลิกเพื่อเพิ่มเกณฑ์หรือกลับทิศทาง';
      }
      const details = rules.map(({key, direction}) => labels.get(key) + (direction === 'asc' ? ' ↑' : ' ↓'));
      const summary = [];
      if (state.scope !== 'all') summary.push(scope.selectedOptions[0].textContent);
      if (details.length) {
        if (ranking) {
          summary.push('รวมอันดับ ' + details.join(' + '));
          if (state.limit) summary.push('ติด ' + state.limit + ' อันดับแรกทุกเกณฑ์');
          summary.push('ผลบวกอันดับน้อยขึ้นก่อน · เฉพาะ SUP ที่คำนวณได้ ไม่รวม Live');
        } else {
          summary.push('เรียงตาม ' + details.join(' แล้วตามด้วย '));
          if (details.length > 1) summary.push('ใช้ค่าถัดไปเมื่อค่าแรกเท่ากัน');
        }
      }
      note.textContent = summary.join(' · ');
      note.hidden = !active;
    }

    function apply(i, controlIndex) {
      if (state.method !== 'rank') state.limit = 0;
      if (!state.rules.length) {
        state.method = 'priority';
        state.limit = 0;
      }
      render();
      again.hidden = true;
      const [first, ...more] = state.rules;
      onChange({ key: first?.key || '', direction: first?.direction || 'desc',
        more, method: state.method, scope: state.scope, limit: state.limit });
      if (typeof i === 'number') {
        const control = rulesEl.children[i]?.querySelectorAll('select')[controlIndex];
        (control || add).focus({preventScroll:true});
      }
    }
    open.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      render();
    });
    preset.addEventListener('click', () => {
      state = preset.getAttribute('aria-pressed') === 'true' ? blank() : lossPreset();
      apply();
    });
    clear.addEventListener('click', () => {
      state = blank();
      apply();
    });
    add.addEventListener('change', () => {
      if (!add.value) return;
      state.rules.push(defaultRule(add.value));
      apply(state.rules.length - 1, 1);
    });
    method.addEventListener('change', () => {
      state.method = method.value;
      if (!state.rules.length && state.method === 'rank') state.rules = lossPreset().rules;
      apply();
    });
    scope.addEventListener('change', () => { state.scope = scope.value; apply(); });
    limit.addEventListener('change', () => { state.limit = Number(limit.value); apply(); });
    again.addEventListener('click', () => apply());
    for (const button of headers) button.addEventListener('click', event => {
      state.rules = headerRules(state.rules, button.dataset.sortKey,
        !panel.hidden || event.shiftKey || state.rules.length > 1 || state.method === 'rank');
      apply();
    });
    render();
  }

  return { bind, rank, eligible, headerRules, lossPreset };
});
