/* Affiliate file history is saved with each daily row, including zero totals. */
(function (root) {
  "use strict";
  const fields = { Shopee: "shopeeIncome", Lazada: "lazadaIncome" };
  const supKey = value => String(value || "").trim().toLowerCase();
  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  // Remove floating point noise without rounding each source to whole baht or cents.
  const add = (left, right) => Number((number(left) + number(right)).toFixed(10));

  function history(row) {
    return (Array.isArray(row._affiliateImports) ? row._affiliateImports : [])
      .filter(item => item && /^[a-f0-9]{64}$/.test(item.id) && fields[item.platform] &&
        typeof item.sup === "string" && Number.isFinite(item.income) && Number.isFinite(item.orders))
      .map(item => ({ id: item.id, platform: item.platform, sup: item.sup,
        income: item.income, orders: item.orders, active: item.active !== false,
        ...(item.statuses ? { statuses:{...item.statuses} } : {}),
        ...(item.balanced === true ? { balanced: true } : {}) }));
  }

  // Orders are shared by both platforms. The user may already have removed
  // some or all of the cleared orders along with the commission.
  function remainingOrders(row, platform) {
    let remove = 0, keep = 0;
    for (const entry of row._affiliateImports || []) {
      if (!entry.active) continue;
      if (entry.platform === platform) remove += entry.orders;
      else keep += entry.orders;
    }
    const current = number(row.orders);
    return Math.max(0, current - remove, Math.min(current, keep));
  }

  // Old dashboard edits could zero a cell while leaving its file credits
  // intact. Reconcile only the affected daily rows, on copies, at import time.
  function reconcileClearedRows(rows, byName, platform, groups, id, mode) {
    const restored = new Map();
    for (const row of rows) {
      if (number(row[fields[platform]]) !== 0 || !row._affiliateImports) continue;
      const active = row._affiliateImports.filter(entry => entry.platform === platform && entry.active);
      // Refunds can cancel sales. A zero replacement is also intentional.
      if (active.some(entry => entry.balanced) ||
          active.reduce((sum, entry) => add(sum, entry.income), 0) === 0) continue;
      const matchesFile = active.some(entry => entry.id === id &&
        (groups.has(entry.sup) || platform === "Lazada" && (entry.income !== 0 || entry.orders !== 0)));
      const matchesName = groups.has(supKey(row.name)) && byName.get(supKey(row.name)) === row;
      if (!matchesFile && !matchesName) continue;
      for (const entry of active) {
        if (entry.id !== id || !groups.has(entry.sup)) continue;
        const target = byName.get(entry.sup) || restored.get(entry.sup);
        if (target && target !== row) throw Error("พบ SUP เดิมในหลายแถว กรุณาตรวจชื่อ SUP ก่อนนำเข้า: " + entry.sup);
        restored.set(entry.sup, row);
      }
      // Normal replacement keeps superseded files blocked. A changed Lazada
      // mapping also needs to release the cleared bucket outside the new SUPs.
      if (mode === "replace" && !active.some(entry => entry.id === id && !groups.has(entry.sup))) continue;
      row.orders = remainingOrders(row, platform);
      row._affiliateImports = row._affiliateImports.filter(entry => entry.platform !== platform || !entry.active);
      if (!row._affiliateImports.length) delete row._affiliateImports;
    }
    return restored;
  }

  async function fingerprint(rows, cryptoProvider = root.crypto) {
    if (!cryptoProvider?.subtle) throw Error("ระบบตรวจไฟล์ซ้ำยังไม่พร้อม กรุณารีเฟรชหน้าเว็บ");
    // Complete parsed rows include order/account data. Names or SUP totals cannot identify a file.
    // Row order, renamed files and Excel container metadata do not change its identity.
    const canonical = rows.map(row => {
      const cells = Array.from(row, value => value == null ? "" : value);
      while (cells.length && cells[cells.length - 1] === "") cells.pop();
      return JSON.stringify(cells);
    }).sort().join("\n");
    const digest = await cryptoProvider.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function merge(inputRows, platform, inputGroups, options = {}) {
    if (!Object.hasOwn(fields, platform)) throw Error("แพลตฟอร์มนำเข้าไม่ถูกต้อง");
    const { id, mode = "add", legacyGroups = [] } = options;
    if (mode !== "add" && mode !== "replace") throw Error("วิธีรวมยอดไม่ถูกต้อง");
    if ((mode === "add" || id) && !/^[a-f0-9]{64}$/.test(id || "")) throw Error("ยังตรวจสอบไฟล์นำเข้าไม่สำเร็จ");
    const field = fields[platform];
    const other = fields[platform === "Shopee" ? "Lazada" : "Shopee"];
    const rows = inputRows.map(row => {
      const entries = history(row);
      const copy = { ...row };
      if (entries.length) copy._affiliateImports = entries;
      else delete copy._affiliateImports;
      return copy;
    });
    const groups = new Map();
    for (const input of inputGroups) {
      const key = supKey(input.supName);
      if (!groups.has(key)) groups.set(key, { supName: input.supName, total: 0, orders: 0 });
      const group = groups.get(key);
      group.total = add(group.total, input.total);
      group.orders += number(input.orders);
    }
    // This repair belongs only to explicit replacement of old pre-history reports.
    if (mode === "replace" && platform === "Lazada") {
      for (const legacy of legacyGroups) {
        const key = supKey(legacy.supName);
        if (!["n", "y"].includes(key) || groups.has(key)) continue;
        const row = rows.find(item => supKey(item.name) === key);
        if (!row || row._affiliateImports?.length || number(row.shopeeIncome) !== 0 ||
            Math.abs(number(row.lazadaIncome) - legacy.total) > 0.000001 ||
            number(row.orders) !== legacy.orders) continue;
        row.lazadaIncome = 0;
        row.orders = 0;
      }
    }
    const byName = new Map(rows.map(row => [supKey(row.name), row]));
    const restored = reconcileClearedRows(rows, byName, platform, groups, id, mode);
    const originals = new Map();
    const seen = new Set();
    for (const row of rows) for (const entry of row._affiliateImports || []) {
      if (entry.platform !== platform) continue;
      if (entry.id === id) seen.add(entry.sup);
      if (mode === "replace") {
        if (!originals.has(entry.sup)) originals.set(entry.sup, new Set());
        originals.get(entry.sup).add(row);
      }
    }
    // A corrected SUP column must not add a previously imported file under new names
    // while its original totals remain on the old SUP rows.
    const remappedLazadaFile = platform === "Lazada" && rows.some(row => (row._affiliateImports || [])
      .some(entry => entry.platform === platform && entry.id === id &&
        (entry.income !== 0 || entry.orders !== 0) && !groups.has(supKey(entry.sup))));
    if (remappedLazadaFile) {
      throw Error("ไฟล์ Lazada นี้เคยนำเข้าด้วย SUP คนละชุด กรุณาตรวจแก้ยอดเดิมก่อนอัปโหลดซ้ำ เพื่อป้องกันยอดซ้ำ");
    }
    const replaced = new Set();
    let appliedGroups = 0;
    let skippedGroups = 0;
    let incomeChange = 0;
    for (const [key, group] of groups) {
      // Check original SUP history across the day, even when its display name was edited.
      if (mode === "add" && seen.has(key)) {
        skippedGroups += 1;
        continue;
      }
      let row = byName.get(key) || restored.get(key);
      if (mode === "replace" && originals.has(key)) {
        const targets = originals.get(key);
        if (targets.size > 1 || (row && !targets.has(row))) {
          throw Error("พบ SUP เดิมในหลายแถว กรุณาตรวจชื่อ SUP ก่อนแทนยอด: " + group.supName);
        }
        row = targets.values().next().value;
      }
      if (!row) {
        row = { platform: group.supName === "Live สด" ? "Live สด" : platform,
          name: group.supName, orders: 0, shopeeIncome: 0, lazadaIncome: 0, adCost: 0 };
        rows.push(row);
        byName.set(key, row);
      }
      if (mode === "replace") {
        if (replaced.has(row)) throw Error("ชื่อ SUP ที่แก้ไว้ตรงกับหลายกลุ่มในไฟล์ กรุณาตรวจชื่อก่อนแทนยอด: " + group.supName);
        replaced.add(row);
      }
      const previous = number(row[field]);
      const entries = row._affiliateImports || [];
      if (mode === "replace") {
        const active = entries.filter(entry => entry.platform === platform && entry.active !== false);
        const hasOtherOrders = entries.some(entry => entry.platform !== platform && entry.active !== false && entry.orders !== 0);
        if (!number(row[other]) && !hasOtherOrders) {
          row.orders = group.orders;
        } else if (active.length) {
          row.orders = remainingOrders(row, platform) + group.orders;
        } else if (!previous) {
          row.orders = number(row.orders) + group.orders;
        }
        row[field] = group.total;
        // Keep history of superseded files so an old file cannot accidentally be added again.
        for (const entry of entries) if (entry.platform === platform) entry.active = false;
      } else {
        row[field] = add(previous, group.total);
        row.orders = number(row.orders) + group.orders;
      }
      if (id) {
        const record = { id, platform, sup: key, income: group.total, orders: group.orders, active: true };
        // Store compact aggregates only. No raw order IDs or customer information.
        const status = options.commissionBySup?.get(key);
        if (status) {
          const amounts = {};
          for (const type of ["approved","pending","completed","cancelled","unknown"]) {
            if (Number.isFinite(status[type]) && status.counts?.[type]) amounts[type]=status[type];
          }
          const sum = Object.values(amounts).reduce((a,b)=>add(a,b),0);
          if (Object.keys(amounts).length && Math.abs(sum-record.income)<0.000001) record.statuses=amounts;
        }
        // Remember a genuine zero even when a manual or pre-history balance
        // offsets the imported amount. It is not a cleared cell on retry.
        for (const entry of entries) if (entry.platform === platform) delete entry.balanced;
        if (mode === "add" && row[field] === 0 && previous !== 0) record.balanced = true;
        const index = entries.findIndex(entry => entry.id === id && entry.platform === platform && entry.sup === key);
        if (index < 0) entries.push(record);
        else entries[index] = record;
        row._affiliateImports = entries;
      }
      seen.add(key);
      appliedGroups += 1;
      incomeChange = add(incomeChange, number(row[field]) - previous);
    }
    return { rows: rows.filter(row => number(row.shopeeIncome) !== 0 || number(row.lazadaIncome) !== 0 ||
      number(row.adCost) !== 0 || number(row.orders) !== 0 || row._affiliateImports?.length || row._metaAds?.length),
      appliedGroups, skippedGroups, restoredGroups: restored.size, incomeChange };
  }
  const api = { fingerprint, merge };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AffAffiliateImports = api;
})(typeof globalThis === "object" ? globalThis : this);
