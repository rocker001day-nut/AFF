/* Pure analysis of the original, unmerged daily campaign rows. No account or network state. */
(function (root) {
  "use strict";
  const budgetChanges = typeof module === "object" && module.exports
    ? require("./budget-changes") : root.AffBudgetChanges;
  const text = value => String(value ?? "").trim();
  const key = value => text(value).toLowerCase();
  const number = value => text(value) && Number.isFinite(Number(value)) ? Number(value) : null;
  const amount = value => number(value) ?? 0;
  const distinct = list => [...new Set(list.map(text).filter(Boolean))].sort();
  const satang = value => Math.round(Number((Math.abs(value) * 100).toFixed(6))) * Math.sign(value);
  const ratio = (top, bottom, scale = 1) => top !== null && bottom > 0 ? top / bottom * scale : null;

  function datesEnding(endDate, size) {
    const end = Date.parse(endDate + "T00:00:00Z");
    if (!Number.isFinite(end) || new Date(end).toISOString().slice(0, 10) !== endDate) {
      throw Error("กรุณาเลือกวันที่สิ้นสุดที่ถูกต้อง");
    }
    return Array.from({ length: size }, (_, i) =>
      new Date(end - (size - i - 1) * 86400000).toISOString().slice(0, 10));
  }

  // Partial click counts would understate traffic and inflate CPC. Require full coverage.
  function sum(list, field) {
    if (!list.length) return null;
    let total = 0;
    for (const entry of list) {
      const value = number(entry[field]);
      if (value === null) return null;
      total += value;
    }
    return total;
  }

  function metrics(spend, income, orders, clicks, impressions) {
    const profit = income === null || spend === null ? null : income - spend;
    return {
      spend, income, profit, orders, clicks, impressions,
      roi: ratio(profit, spend, 100), cpc: ratio(spend, clicks), epc: ratio(income, clicks),
      ctr: ratio(clicks, impressions, 100), cpm: ratio(spend, impressions, 1000),
      conversionRate: ratio(orders, clicks, 100)
    };
  }

  function summarize(days) {
    const rows = days.filter(day => !day.missing);
    return {
      ...metrics(sum(rows, "spend"), sum(rows, "income"), sum(rows, "orders"),
        sum(rows, "clicks"), sum(rows, "impressions")),
      activeDays: rows.length,
      matchedDays: rows.filter(day => day.spend > 0 && day.income > 0).length,
      ambiguous: rows.some(day => day.ambiguous)
    };
  }

  const statusKeys = ["approved", "pending", "completed", "cancelled", "unknown"];
  const statusTotals = () => Object.fromEntries(statusKeys.map(k => [k, 0]));
  function addCommission(group, row) {
    const ledger = Array.isArray(row._affiliateImports) ? row._affiliateImports : [];
    for (const [platform, field] of [["Shopee", "shopeeIncome"], ["Lazada", "lazadaIncome"]]) {
      const value = amount(row[field]);
      const entries = ledger.filter(e => e && e.platform === platform && e.active !== false);
      // A manual edit breaks attribution for that platform only.
      if (Math.abs(entries.reduce((n, e) => n + amount(e.income), 0) - value) > 0.000001) {
        group.commission.unknown += value;
        continue;
      }
      for (const e of entries) {
        const sums = e.statuses;
        if (!sums || Math.abs(statusKeys.reduce((n,k) => n + amount(sums[k]), 0) - amount(e.income)) > 0.000001) {
          group.commission.unknown += amount(e.income);
          continue;
        }
        group.hasStatus = true;
        for (const k of statusKeys) group.commission[k] += amount(sums[k]);
      }
    }
  }

  function statusSummary(days) {
    if (days.some(d => d.ambiguous) || !days.some(d => d.hasStatus)) return null;
    const total = statusTotals();
    for (const d of days) {
      if (!d.commission) continue;
      for (const k of statusKeys) total[k] += d.commission[k];
    }
    return total;
  }

  function dailyBudgets(parts, frequencies) {
    const budgets = [];
    for (const part of parts) {
      if (!/^(active|running|เปิด|เปิดใช้งาน|กำลังใช้งาน|กำลังแสดงผล)$/i.test(text(part.status)) ||
          part.unverifiedAccount || !text(part.account) || !(number(part.budget) > 0) ||
          frequencies.get(key(part.campaignId)) !== 1) return [];
      budgets.push(Number(part.budget));
    }
    return budgets;
  }

  // Presence of another platform is checked across the whole day's original
  // report, before filtering. A single SUP need not earn on both platforms.
  function coverage(rows) {
    const found = new Set();
    for (const row of rows) {
      if (!row || row.platform === "Live สด" || text(row.name) === "Live สด") continue;
      if (amount(row.shopeeIncome)) found.add("Shopee");
      if (amount(row.lazadaIncome)) found.add("Lazada");
      if (Array.isArray(row._affiliateImports)) {
        for (const entry of row._affiliateImports) {
          if (entry && entry.active !== false && entry.income === 0) found.add(entry.platform);
        }
      }
      if (found.has("Shopee") && found.has("Lazada")) break;
    }
    return found;
  }

  function describe(item, threshold, minDays) {
    const last = item.daily.at(-1);
    if (item.name === "ไม่ระบุ SUP") return ["review", "ตรวจรหัส SUP ก่อนวิเคราะห์"];
    if (item.ambiguous) return ["review", "ค่าคอมของ SUP นี้ยังแยกตามตัวกรองไม่ได้"];
    if (last.missing) return ["review", "ไม่พบ SUP ในวันสุดท้าย"];
    if (last.incomplete) return ["review", "ค่าแอดไม่ตรงกับรายละเอียดแคมเปญ"];
    if (!(last.spend > 0)) return ["review", "ไม่พบค่าแอดในวันสุดท้าย"];
    if (!(last.income > 0)) return ["review", "ตรวจค่าคอมของวันสุดท้ายก่อนตัดสินใจ"];
    if (item.lossStreak >= minDays) {
      const count = item.lossStreak >= 7 ? Math.max(7, minDays) : minDays;
      const recent = item.daily.slice(-count);
      const intro = "ขาดทุน " + item.lossStreak + " วันติด";
      if (recent.some(day => !(day.clicks > 0))) return ["watch", intro + " ยังตรวจ CPC ได้ไม่ครบ"];
      if (recent.some(day => !(day.income > 0) || day.incomplete)) return ["review", intro + " มีวันที่ต้องตรวจยอด"];
      const absent = distinct(recent.flatMap(day => day.absent));
      if (absent.length) return ["review", intro + " ตรวจยอด " + absent.join(" และ ") + " ให้ครบ"];
      const cpc = ratio(sum(recent, "spend"), sum(recent, "clicks"));
      const note = intro + " · CPC " + count + " วัน " + cpc.toFixed(2) + " บาท";
      if (cpc <= threshold) return ["watch", note + " ไม่เกินเกณฑ์"];
      return [item.lossStreak >= 7 ? "stop" : "reduce", note + " เกินเกณฑ์"];
    }
    if (item.winStreak >= 3 && item.profit > 0) {
      const recent = item.daily.slice(-3);
      if (recent.some(day => !(day.clicks > 0))) return ["watch", "กำไรต่อเนื่อง แต่ข้อมูลคลิกลิงก์ยังไม่ครบ"];
      if (recent.some(day => day.incomplete)) return ["review", "ตรวจค่าแอดในช่วง 3 วันที่ผ่านมา"];
      const absent = distinct(recent.flatMap(day => day.absent));
      if (absent.length) return ["review", "ตรวจยอด " + absent.join(" และ ") + " ให้ครบก่อนประเมินงบ"];
      return ["grow", "กำไร " + item.winStreak + " วันติด และกำไรรวมเป็นบวก"];
    }
    const before = item.daily.at(-item.winStreak - 1);
    if (item.winStreak && before?.spend > 0 && satang(before.profit) < 0) {
      return ["rebound", "กลับมามีกำไร " + item.winStreak + " วันติดหลังจากขาดทุน"];
    }
    if (item.lossStreak) return ["watch", "ขาดทุน " + item.lossStreak + " วันติด ยังไม่ถึงเกณฑ์"];
    return ["steady", "ยังไม่เข้าเกณฑ์ปรับงบ"];
  }

  const dimensions = ["account", "team", "tag"];

  // Local groups describe missing fields only. They are never persisted in an ad report,
  // used to infer a campaign ID or used as evidence that a budget can be changed.
  function withLabels(part, fallback) {
    const campaign = text(part.campaign);
    const account = text(part.account) || text(part.accountName);
    const team = text(part.team) || text(campaign.match(/\[([^\]]+)\]/)?.[1]).toUpperCase();
    const tag = text(part.tag) || text(campaign.match(/\{([^{}]+)\}/)?.[1]).toUpperCase();
    const manualAccount = !account && !!fallback?.account;
    const manual = manualAccount || (!team && !!fallback?.team) || (!tag && !!fallback?.tag);
    return { ...part, account:account || text(fallback?.account), team:team || text(fallback?.team),
      tag:tag || text(fallback?.tag), manual, unverifiedAccount: !text(part.account) };
  }

  function groupDay(rows, split, groups, includeCommission = false) {
    const buckets = new Map(), frequencies = new Map();
    for (const row of rows) {
      if (!row || row.platform === "Live สด" || text(row.name) === "Live สด") continue;
      const name = text(split(row.name)?.supId);
      const id = key(name);
      if (!id) continue;
      if (!buckets.has(id)) buckets.set(id, { name, spend: 0, income: 0, orders: 0, parts: [], incomplete: false,
        commission: statusTotals(), hasStatus: false });
      const group = buckets.get(id);
      const spend = amount(row.adCost);
      group.spend += spend;
      group.income += amount(row.shopeeIncome) + amount(row.lazadaIncome);
      group.orders += amount(row.orders);
      if (includeCommission) addCommission(group, row);
      const parts = Array.isArray(row._metaAds) ? row._metaAds.filter(Boolean) : [];
      for (const part of parts) {
        const budgetId = key(part.campaignId);
        if (budgetId) frequencies.set(budgetId, (frequencies.get(budgetId) || 0) + 1);
      }
      if (parts.length) {
        const partSpend = sum(parts, "spend");
        if (partSpend !== null && !satang(partSpend - spend) &&
            parts.every(part => !text(part.sup) || key(split(part.sup)?.supId) === id)) {
          group.parts.push(...parts);
          continue;
        }
        group.incomplete = true;
      }
      if (spend !== 0) group.parts.push({spend, untracked:true});
    }
    for (const [id,group] of buckets) {
      // Commission-only rows do not add an extra unassigned account to a tracked SUP.
      if (!group.parts.length) group.parts.push({spend:group.spend, untracked:true});
      const fallback = id === "ไม่ระบุ sup" ? null : groups?.get(id);
      group.parts = group.parts.map(part => withLabels(part, fallback));
    }
    return { buckets, frequencies };
  }

  function analyze(days, options = {}) {
    const size = [7, 14, 30].includes(Number(options.window)) ? Number(options.window) : 7;
    const threshold = Math.max(0, number(options.threshold) ?? 1);
    const minDays = Math.min(size, Math.max(1, Math.floor(number(options.minDays) ?? 3)));
    const endDate = options.endDate || days.map(day => day.date).sort().at(-1);
    const calendar = datesEnding(endDate, size * 2);
    const dates = calendar.slice(size);
    const split = options.splitSupName || (name => ({ supId: text(name).replace(/^(SUP\d+) \| .+$/i, "$1") }));
    const missing = new Set(options.unassigned || []);
    const filtered = dimensions.filter(field => missing.has(field) || text(options[field]));
    const matches = part => filtered.every(field => missing.has(field) ? !part[field] : key(part[field]) === key(options[field]));
    const unknown = { account:new Set(), team:new Set(), tag:new Set() };
    const supNames = new Map(), manual = new Set();
    const source = new Map(days.map(day => [day.date, day.rows]));
    const platformsByDate = new Map(calendar.map(date => [date, coverage(source.get(date) || [])]));
    const expected = ["Shopee", "Lazada"].filter(platform => calendar.some(date => platformsByDate.get(date).has(platform)));
    const bySup = new Map(), accounts = new Set(), teams = new Set(), tags = new Set();
    const accountLabels = Object.create(null);
    for (const date of calendar) {
      const rows = source.get(date);
      if (!Array.isArray(rows)) continue;
      const absent = expected.filter(platform => !platformsByDate.get(date).has(platform));
      const { buckets, frequencies } = groupDay(rows, split, options.groups, date >= dates[0]);
      for (const [id, group] of buckets) {
        if (date >= dates[0]) {
          supNames.set(id, group.name);
          for (const p of group.parts) {
            if (p.account) {
              accounts.add(p.account);
              if (text(p.accountName) || !accountLabels[p.account]) accountLabels[p.account] = text(p.accountName) || p.account;
            }
            if (p.team) teams.add(p.team);
            if (p.tag) tags.add(p.tag);
            for (const field of dimensions) if (!p[field]) unknown[field].add(id);
            if (p.manual) manual.add(id);
          }
        }
        const parts = filtered.length ? group.parts.filter(matches) : group.parts;
        if (!parts.length) continue;
        const ambiguous = parts.length < group.parts.length;
        const detailed = !parts.some(part => part.untracked);
        const spend = ambiguous ? sum(parts, "spend") : group.spend;
        const budgets = detailed && !ambiguous ? dailyBudgets(parts, frequencies) : [];
        const allocations = budgets.length ? parts.map(p =>
          [key(p.account), key(p.campaignId), satang(p.budget)]).sort((a,b) => a[1].localeCompare(b[1])) : [];
        const day = {
          ...metrics(spend, ambiguous ? null : group.income, ambiguous ? null : group.orders,
            detailed ? sum(parts, "clicks") : null, detailed ? sum(parts, "impressions") : null),
          date, missing: false, ambiguous, incomplete: group.incomplete, absent, manual: parts.some(p => p.manual),
          commission: ambiguous ? null : group.commission, hasStatus: !ambiguous && group.hasStatus,
          budgets, budget: budgets.length ? budgets.reduce((a,b) => a + b, 0) : null,
          budgetScope: budgets.length ? JSON.stringify(allocations.map(([account,id]) => [account,id])) : null,
          budgetSplit: budgets.length ? JSON.stringify(allocations) : null,
          accounts: distinct(parts.map(p => p.account)), teams: distinct(parts.map(p => p.team)),
          tags: distinct(parts.map(p => p.tag))
        };
        if (!bySup.has(id)) bySup.set(id, { name: group.name, firstObserved: date, records: new Map() });
        const entry = bySup.get(id);
        entry.name = group.name;
        entry.records.set(date, day);
      }
    }

    const items = [];
    for (const { name, firstObserved, records } of bySup.values()) {
      const history = calendar.map(date => records.get(date) || {
        date, missing: true, ambiguous: false, absent: [], budget: null, ...metrics(null, null, null, null, null)
      });
      const daily = history.slice(size);
      const totals = summarize(daily);
      if (!totals.activeDays) continue;
      const previous = summarize(history.slice(0, size));
      const item = {
        ...totals, name, daily, firstObserved, budget: daily.at(-1).budget, budgets: daily.at(-1).budgets || [],
        commission: statusSummary(daily), manual: daily.some(day => day.manual),
        budgetChanges: daily.some(day => day.budget > 0) && budgetChanges
          ? budgetChanges.compare(history).filter(change => change.date >= dates[0]) : [],
        missingDays: size - totals.activeDays,
        accounts: distinct(daily.flatMap(day => day.accounts || [])),
        teams: distinct(daily.flatMap(day => day.teams || [])),
        tags: distinct(daily.flatMap(day => day.tags || [])),
        previousProfit: previous.profit, previousRoi: previous.roi, previousDays: previous.activeDays,
        winStreak: 0, lossStreak: 0, flags: []
      };
      for (const length of [3, 7, 14, 30]) {
        const recent = length <= history.length ? summarize(history.slice(-length)) : null;
        for (const metric of ["profit", "spend", "roi"]) item[metric + length] = recent?.[metric] ?? null;
      }
      for (let i = daily.length - 1; i >= 0; i--) {
        const day = daily[i];
        if (day.missing || day.ambiguous || !(day.spend > 0)) break;
        const sign = satang(day.profit);
        if (sign > 0 && !item.lossStreak) item.winStreak++;
        else if (sign < 0 && !item.winStreak) item.lossStreak++;
        else break;
      }
      if (item.ambiguous) item.flags.push("ค่าคอมแยกตามตัวกรองไม่ได้");
      if (daily.some(day => day.incomplete)) item.flags.push("ค่าแอดไม่ตรงกับรายละเอียด");
      if (item.missingDays) item.flags.push("ไม่พบรายการ " + item.missingDays + " วัน");
      if (daily.some(day => day.spend > 0 && day.income === 0)) item.flags.push("มีวันใช้ค่าแอดแต่ไม่พบค่าคอม");
      if (daily.some(day => day.income > 0 && day.spend === 0)) item.flags.push("มีวันพบค่าคอมแต่ไม่มีค่าแอด");
      if (item.clicks === null && item.spend > 0) item.flags.push("ข้อมูลคลิกลิงก์ไม่ครบ");
      [item.category, item.reason] = describe(item, threshold, minDays);
      items.push(item);
    }
    return {
      items, endDate, startDate: dates[0], dates, missingDates: dates.filter(date => !source.get(date)?.length),
      accounts: distinct([...accounts]), accountLabels, teams: distinct([...teams]), tags: distinct([...tags]),
      supNames: distinct([...supNames.values()]), manualCount: manual.size,
      unassigned: Object.fromEntries(dimensions.map(field => [field, unknown[field].size]))
    };
  }

  const api = { analyze, groupDay };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AffSupInsights = api;
})(typeof globalThis === "object" ? globalThis : this);
