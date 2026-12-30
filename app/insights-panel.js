/* On-demand reporting only. No network or storage access outside injected loadDays. */
(function (host) {
  "use strict";
  const categories = {
    review: "ตรวจข้อมูล", stop: "พิจารณาปิด", reduce: "พิจารณาลดงบ",
    watch: "รอดูผล", grow: "พิจารณาเพิ่มงบ", rebound: "เริ่มฟื้น", steady: "ติดตาม"
  };
  const pageSize = 25;
  const currency = new Intl.NumberFormat("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const integers = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 0 });
  const finite = Number.isFinite;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = n => finite(n) ? currency.format(n) : "—";
  const sign = n => finite(n) ? (Math.abs(n) < .005 ? "0.00" : (n > 0 ? "+" : "") + num(n)) : "—";
  const tone = n => !finite(n) || Math.abs(n) < .005 ? "" : n > 0 ? "ip-positive" : "ip-negative";
  const pct = n => finite(n) ? sign(n) + "%" : "—";
  const day = date => date ? esc(date.split("-").reverse().join("/")) : "—";
  const shortDate = date => day(date).slice(0, 5);
  const list = values => (values || []).join(", ");
  const teamLabel = name => "[" + name + "]";
  const cards = [
    ["all", "ทั้งหมด", () => true],
    ["loss3", "ขาดทุน ≥ 3 วันติด", x => x.lossStreak >= 3],
    ["loss7", "ขาดทุน ≥ 7 วันติด", x => x.lossStreak >= 7],
    ["gain3", "กำไร ≥ 3 วันติด", x => x.winStreak >= 3],
    ["review", "ตรวจข้อมูล", x => x.category === "review"]
  ];
  function filterItems(items, filter) {
    const query = filter.search.trim().toLowerCase();
    const match = cards.find(c => c[0] === filter.card)[2];
    const metric = filter.sort === "streak" ? "lossStreak" : filter.sort;
    const direction = ["streak", "spend", "profit", "cpc"].includes(filter.sort) ? -1 : 1;
    const key = metric === "loss" ? "profit" : metric;
    const compare = (a, b) => finite(a) && finite(b) ? (a - b) * direction : Number(finite(b)) - Number(finite(a));
    return items.filter(x => match(x) && (!filter.status || x.category === filter.status) &&
      String(x.name).toLowerCase().includes(query)).sort((a,b) => compare(a[key], b[key]) || a.name.localeCompare(b.name, "th"));
  }
  // The minimum must not make a reduction raise an existing budget below that minimum.
  function simulate(items, percent, minimum) {
    const eligible = items.filter(x => finite(x.budget) && x.budget > 0 && !x.ambiguous);
    const budgets = eligible.flatMap(x => x.budgets?.length ? x.budgets : [x.budget]);
    const before = budgets.reduce((sum,n) => sum + Math.round(n * 100), 0);
    const after = budgets.reduce((sum,n) =>
      sum + Math.round(Math.max(Math.min(n, minimum), n * (1 + percent / 100)) * 100), 0);
    return { count: eligible.length, before: before / 100, after: after / 100, delta: (after - before) / 100 };
  }
  function csvText(value) {
    if (finite(value)) return String(Math.round(value * 10000) / 10000);
    const s = String(value ?? "").replace(/[\r\n]+/g, " ");
    return '"' + (/^\s*[=+@-]/.test(s) ? "'" : "") + s.replace(/"/g,'""') + '"';
  }
  function csv(items, result) {
    const rows = [["วันเริ่ม","วันสิ้นสุด","SUP","บัญชี","ทีม","ป้าย","ค่าแอด","ค่าคอม","กำไร","ROI (%)","กำไร 3 วัน","กำไร 7 วัน",
      "ขาดทุนติดกัน (วัน)","กำไรติดกัน (วัน)","คลิกลิงก์","CPC","EPC","CTR (%)","CPM","อัตราออเดอร์ต่อคลิก (%)",
      "งบรายวัน ณ วันสุดท้าย","กำไรช่วงก่อน","จำนวนวันที่พบ","สถานะ","เหตุผล","ข้อสังเกต"]];
    for (const x of items) rows.push([result.startDate,result.endDate,x.name,list(x.accounts),list(x.teams),list(x.tags),
      x.spend,x.income,x.profit,x.roi,x.profit3,x.profit7,x.lossStreak,x.winStreak,x.clicks,x.cpc,x.epc,x.ctr,x.cpm,
      x.conversionRate,x.budget,x.previousProfit,x.activeDays,categories[x.category],x.reason,list(x.flags)]);
    return "\ufeff" + rows.map(row => row.map(csvText).join(",")).join("\r\n");
  }
  function download(items, result) {
    const href = URL.createObjectURL(new Blob([csv(items, result)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = href;
    link.download = "AFF-SUP-" + result.startDate + "-" + result.endDate + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1500);
  }
  function options(values, labelFn) {
    return values.map(x => '<option value="' + esc(x) + '">' + esc(labelFn(x)) + '</option>').join("");
  }

  const markup = `
    <div class="ip-head">
      <div class="ip-title">
        <svg viewBox="0 0 32 32" width="36" height="36" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
          <path d="M5 26h22M7 21v-4m8 4v-8m8 8V9M5 11l7-5 5 3 8-6m-5 0h5v5"/>
        </svg>
        <div><h3>วิเคราะห์แอดราย SUP</h3><div data-ip="dates"></div></div>
      </div>
      <div class="ip-range" role="group" aria-label="ช่วงวิเคราะห์ย้อนหลัง">
        <button type="button" data-period="7">7 วัน</button><button type="button" data-period="14">14 วัน</button><button type="button" data-period="30">30 วัน</button>
      </div>
      <button type="button" data-action="close" class="ip-close" aria-label="ปิดหน้าวิเคราะห์แอด">×</button>
    </div>
    <div data-ip="message" role="status"></div>
    <div class="ip-controls">
      <label>บัญชีโฆษณา<select data-field="account"></select></label>
      <label>ทีม<select data-field="team"></select></label>
      <label>ป้ายแคมเปญ<select data-field="tag"></select></label>
      <label>เกณฑ์ CPC (บาท)<input data-field="threshold" type="number" min="0" step="any" value="1" inputmode="decimal"></label>
      <label>ขาดทุนติดกัน (วัน)<input data-field="minDays" type="number" min="1" max="7" step="1" value="3" inputmode="numeric"></label>
    </div>
    <div class="ip-cards" data-ip="cards" role="group" aria-label="กรองตามผลรายวัน"></div>
    <div class="ip-notes" data-ip="notes"></div>
    <div class="ip-find">
      <input data-field="search" type="search" placeholder="ค้นหา SUP" aria-label="ค้นหา SUP ที่วิเคราะห์">
      <select data-field="status" aria-label="กรองคำแนะนำ"><option value="">ทุกคำแนะนำ</option>${options(Object.keys(categories), key => categories[key])}</select>
      <select data-field="sort" aria-label="เรียงข้อมูล">
        <option value="loss">ขาดทุนสูงสุด (บาท)</option><option value="profit">กำไรสูงสุด (บาท)</option>
        <option value="streak">ขาดทุนติดกันนานที่สุด</option><option value="roi">ROI ต่ำสุด</option>
        <option value="spend">ค่าแอดสูงสุด</option><option value="cpc">CPC สูงสุด</option>
      </select>
      <button type="button" data-action="clear">ล้างตัวกรอง</button>
    </div>
    <div class="ip-picks">
      <label><input type="checkbox" data-field="all"> เลือกทุกหน้าที่กรอง</label>
      <span data-ip="count" aria-live="polite"></span>
      <button type="button" data-action="export" class="ip-export" disabled>ดาวน์โหลดที่เลือก (CSV)</button>
    </div>
    <details class="ip-whatif" data-ip="sim" hidden>
      <summary>จำลองงบรายวันของ SUP ที่เลือก</summary>
      <div class="ip-picks">
        <label>ปรับงบ (%) <input data-field="change" type="number" min="-100" max="1000" value="-20" step="any"></label>
        <label>ขั้นต่ำต่อแคมเปญ (บาท) <input data-field="floor" type="number" min="0" step="any" value="45"></label>
        <strong data-ip="comparison" aria-live="polite"></strong>
      </div>
      <small>จำลองจากรายการที่มีงบรายวัน ณ วันสุดท้ายเท่านั้น ค่าแอดที่จ่ายไปคือยอดใช้จริง การจำลองไม่มีผลกับโฆษณา</small>
    </details>
    <div class="ip-table" data-ip="table"></div>
    <div class="ip-pages">
      <span>กดชื่อ SUP ดูยอดรายวัน · หน่วยบาท</span>
      <button type="button" data-action="prev">‹ ก่อนหน้า</button><span data-ip="page"></span>
      <button type="button" data-action="next">ถัดไป ›</button>
    </div>
    <details class="ip-guide"><summary>อ่านตัวเลขและคำแนะนำอย่างไร</summary>
      <p>กำไร = ค่าคอม Shopee + Lazada − ค่าแอด · ROI = กำไรรวม ÷ ค่าแอดรวม × 100 · กำไร 3 และ 7 วันนับย้อนจากวันที่สิ้นสุด</p>
      <p>กำไรอิงยอดที่นำเข้า ซึ่งอาจมีค่าคอมที่รอตรวจหรือถูกยกเลิก ตรวจสถานะในไฟล์และยอดโอนจริงก่อนปรับงบ</p>
      <p>ใช้ไฟล์ Meta แบบรายวัน เลือกจำนวนเงินที่ใช้จ่าย คลิกลิงก์ และการแสดงผล พร้อมรหัสบัญชีและรหัสแคมเปญ เพื่อแยกต้นทุนและวัดผลต่อคลิก</p>
      <p>CPC = ค่าแอดต่อคลิกลิงก์ · EPC = ค่าคอมต่อคลิกลิงก์ หรือราคาเฉลี่ยต่อคลิกที่คุ้มทุนตามยอดย้อนหลัง · CTR = คลิกลิงก์ ÷ จำนวนแสดงผล × 100 · CPM = ค่าแอดต่อการแสดงผล 1,000 ครั้ง · ออเดอร์ต่อคลิกอิงจำนวนออเดอร์ที่บันทึกในเว็บ</p>
      <p>เครื่องหมาย — หมายถึงข้อมูลไม่พอหรือหารด้วยศูนย์ไม่ได้ หาก SUP เดียวใช้หลายบัญชีหรือทีมแล้วแยกค่าคอมไม่ได้ ให้กลับไปดูยอดรวมทุกกลุ่ม</p>
      <p>การ์ดนับวันติดต่อกันจนถึงวันสุดท้ายที่เลือก เกณฑ์วันขาดทุนใช้กับคำแนะนำลดงบ และระบบพิจารณาปิดเมื่อขาดทุนอย่างน้อย 7 วันติดร่วมกับ CPC เกินเกณฑ์</p>
      <p>ตรวจว่าไฟล์ครบและค่าคอมตรงกับค่าแอดก่อนปรับงบ คำแนะนำใช้ข้อมูลที่บันทึกไว้เท่านั้น การเลือกหรือดาวน์โหลดจะไม่เปลี่ยนงบหรือสถานะโฆษณา</p>
    </details>`;

  function detail(x, period, labels) {
    const metrics = [
      ["กำไรช่วงก่อน", sign(x.previousProfit)], ["ROI ช่วงก่อน", pct(x.previousRoi)],
      ["วันมีข้อมูลช่วงก่อน", x.previousDays + " / " + period], ["งบรายวันล่าสุด", num(x.budget)],
      ["CPC คุ้มทุนย้อนหลัง", num(x.epc)], ["กำไรต่อคลิก", sign(finite(x.epc) && finite(x.cpc) ? x.epc - x.cpc : null)],
      ["แสดงผล", finite(x.impressions) ? integers.format(x.impressions) : "—"],
      ["ออเดอร์ที่บันทึก", finite(x.orders) ? integers.format(x.orders) : "—"],
      ["คลิกลิงก์", finite(x.clicks) ? integers.format(x.clicks) : "—"],
      ["CTR", finite(x.ctr) ? num(x.ctr) + "%" : "—"], ["CPM", num(x.cpm)],
      ["ออเดอร์ต่อคลิก", finite(x.conversionRate) ? num(x.conversionRate) + "%" : "—"]
    ];
    const accounts = x.accounts.map(id => labels[id] && labels[id] !== id ? labels[id] + " (" + id + ")" : id);
    const source = [list(accounts),list(x.teams.map(teamLabel)),list(x.tags.map(t => "{" + t + "}"))].filter(Boolean).join(" · ");
    return `<div class="ip-detail">
      <strong>${esc(x.name)}</strong> · ${esc(source || "ไม่ระบุบัญชีหรือทีม")} · พบข้อมูล ${x.activeDays} จาก ${period} วัน
      <div>${esc(x.reason)}</div>
      ${x.flags.length ? '<div class="ip-alert">' + esc(x.flags.join(" · ")) + '</div>' : ""}
      <dl>${metrics.map(([label,value]) => '<div><dt>' + label + '</dt><dd>' + esc(value) + '</dd></div>').join("")}</dl>
      ${x.commission ? '<p>ค่าคอมตามสถานะในไฟล์ (บาท) · ยืนยันแล้ว ' + num(x.commission.approved) +
        ' · รอตรวจ ' + num(x.commission.pending) + ' · ออเดอร์สำเร็จแต่ยังไม่ยืนยันค่าคอม ' + num(x.commission.completed) +
        ' · ยกเลิก ' + num(x.commission.cancelled) + ' · ไม่ทราบสถานะ ' + num(x.commission.unknown) + '</p>' : ""}
      ${x.budgetChanges?.length ? '<details class="ip-guide"><summary>ประวัติงบรายวันและกำไรก่อน–หลัง</summary>' +
        x.budgetChanges.slice().reverse().map(b => '<p>' + day(b.date) + ' · งบ ' + num(b.before) + ' → ' + num(b.after) +
          ' บาท/วัน · กำไร 3 วัน ' + sign(b.before3) + ' → ' + sign(b.after3) + ' · กำไร 7 วัน ' + sign(b.before7) +
          ' → ' + sign(b.after7) + '</p>').join("") +
        '<small>เทียบงบที่พบในรายงานของแคมเปญชุดเดียวกัน เว้นวันที่งบเปลี่ยน และแสดงกำไรเฉพาะช่วงที่มีข้อมูลครบ</small></details>' : ""}
      <div class="ip-daily" tabindex="0" role="region" aria-label="รายวัน เรียงจากวันล่าสุด">
        <div class="ip-dates"><span>วันที่</span><span>กำไร</span><span>ROI</span><span>ค่าแอด</span><span>ค่าคอม</span><span>CPC</span><span>EPC</span></div>
        ${x.daily.slice().reverse().map(d => `<div><span>${shortDate(d.date)}</span>${d.missing ? '<span class="ip-missing">ไม่มีรายการ</span>' :
          `<b class="${tone(d.profit)}">${sign(d.profit)}</b><span class="${tone(d.roi)}">${pct(d.roi)}</span><span>${num(d.spend)}</span><span>${num(d.income)}</span><span>${num(d.cpc)}</span><span>${num(d.epc)}</span>`}</div>`).join("")}
      </div>
    </div>`;
  }
  function row(x, index, period, checked, expanded, labels) {
    const badges = [...x.teams.map(teamLabel),...x.tags.map(t => "{" + t + "}")].join(" ");
    const trend = x.daily.slice(-7).map(d => `<i class="${tone(d.profit)}" title="${shortDate(d.date)} · ${sign(d.profit)}"></i>`).join("");
    const streak = x.lossStreak ? "ขาดทุน " + x.lossStreak + " วันติด" : x.winStreak ? "กำไร " + x.winStreak + " วันติด" : "";
    const financial = (label, n) => `<td data-label="${label}" class="${tone(n)}">${sign(n)}</td>`;
    return `<tr data-picked="${checked}" class="ip-row">
      <td class="ip-box"><input type="checkbox" data-index="${index}" aria-label="เลือก ${esc(x.name)}" ${checked ? "checked" : ""}></td>
      <td class="ip-name">
        <button type="button" data-expand="${index}" aria-expanded="${expanded}">${esc(x.name)} <span>${expanded ? "▴" : "▾"}</span></button>
        <small>${esc(badges)}</small><div class="ip-trend">${trend}<span>${streak}</span></div>
      </td>
      ${financial("กำไร 3 วัน", x.profit3)}${financial("กำไร 7 วัน", x.profit7)}
      ${period > 7 ? financial("กำไร " + period + " วัน",x.profit) : ""}
      <td data-label="ROI ${period} วัน" class="${tone(x.roi)}">${pct(x.roi)}</td>
      <td data-label="ค่าแอด / ค่าคอม">${num(x.spend)}<small>${num(x.income)}</small></td>
      <td data-label="CPC / EPC">${num(x.cpc)}<small>${num(x.epc)}</small></td>
      <td class="ip-reason"><strong data-type="${esc(x.category)}">${categories[x.category]}</strong><small>${esc(x.reason)}</small></td>
    </tr>${expanded ? '<tr class="ip-expanded"><td colspan="' + (period > 7 ? 9 : 8) + '">' + detail(x,period,labels) + '</td></tr>' : ""}`;
  }

  function bind({ root, onClose, splitSupName, loadDays, analyze = host.AffSupInsights.analyze }) {
    const field = name => root.querySelector('[data-field="' + name + '"]');
    const part = name => root.querySelector('[data-ip="' + name + '"]');
    const action = name => root.querySelector('[data-action="' + name + '"]');
    let days, endDate, period, result, filtered, card, page, expanded, coverage, generation = 0;
    const selected = new Set();
    let pendingPeriod;

    function simulation(chosen) {
      const percent = field("change").valueAsNumber, floor = field("floor").valueAsNumber;
      if (!finite(percent) || percent < -100 || percent > 1000 || !finite(floor) || floor < 0) {
        part("comparison").textContent = "ระบุเปอร์เซ็นต์ −100 ถึง 1,000 และงบขั้นต่ำตั้งแต่ 0 บาท";
        return;
      }
      const plan = simulate(chosen, percent, floor);
      part("comparison").textContent = !plan.count ? "ยังไม่มีงบรายวันที่ตรวจสอบได้ในรายการที่เลือก" :
        `คำนวณได้ ${plan.count} จาก ${chosen.length} SUP · ${num(plan.before)} → ${num(plan.after)} บาท/วัน (${sign(plan.delta)})`;
    }
    function selection() {
      const chosen = [...selected];
      const sum = chosen.reduce((s,x) => s + (x.profit ?? 0), 0);
      field("all").checked = !!filtered.length && selected.size === filtered.length;
      field("all").indeterminate = selected.size > 0 && selected.size < filtered.length;
      field("all").disabled = !filtered.length;
      action("export").disabled = !chosen.length;
      part("count").textContent = `เลือก ${chosen.length} จาก ${filtered.length} SUP` +
        (chosen.length && chosen.every(x => finite(x.profit)) ? " · กำไรรวม " + sign(sum) + " บาท" : "");
      part("sim").hidden = !chosen.length;
      if (chosen.length) simulation(chosen);
    }
    function table() {
      const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
      const first = (page - 1) * pageSize;
      const body = filtered.slice(first, first + pageSize).map((x, i) =>
        row(x, first + i, period, selected.has(x), expanded === x, result.accountLabels || {})).join("");
      part("table").innerHTML = !body ? '<p class="ip-empty">ไม่มี SUP ตรงกับตัวกรองหรือช่วงวันที่นี้</p>' :
        `<table aria-label="รายละเอียดกำไรและคำแนะนำราย SUP">
          <thead><tr><th>เลือก</th><th>SUP · 7 วันล่าสุด</th><th>กำไร 3 วัน</th><th>กำไร 7 วัน</th>
          ${period > 7 ? "<th>กำไร " + period + " วัน</th>" : ""}
          <th>ROI ${period} วัน</th><th>ค่าแอด<small>ค่าคอม</small></th><th>CPC<small>EPC</small></th><th>คำแนะนำ</th>
          </tr></thead><tbody>${body}</tbody></table>`;
      part("page").textContent = page + " / " + pages;
      action("prev").disabled = page === 1;
      action("next").disabled = page === pages;
      selection();
    }
    function applyFilters() {
      filtered = filterItems(result.items, { status: field("status").value, sort: field("sort").value, search: field("search").value, card });
      for (const x of selected) if (!filtered.includes(x)) selected.delete(x);
      for (const button of root.querySelectorAll("[data-card]")) button.setAttribute("aria-pressed", String(button.dataset.card === card));
      expanded = null;
      page = 1;
      table();
    }
    function setOptions(key, values, label, format) {
      const select = field(key);
      const old = select.value;
      select.innerHTML = '<option value="">' + label + '</option>' + options(values, format);
      select.value = values.includes(old) ? old : "";
      select.disabled = !values.length;
      return select.value !== old;
    }
    function render() {
      const calculate = () => analyze(days, {
        endDate, window: period, splitSupName, threshold: field("threshold").valueAsNumber,
        minDays: field("minDays").valueAsNumber, account: field("account").value,
        team: field("team").value, tag:field("tag").value
      });
      result = calculate();
      const changes = [
        setOptions("account", result.accounts, "ทุกบัญชี", id => {
          const name = result.accountLabels?.[id];
          return name && name !== id ? name + " · " + id : id;
        }),
        setOptions("team",result.teams,"ทุกทีม",teamLabel),
        setOptions("tag",result.tags,"ทุกป้าย",t => "{" + t + "}")
      ];
      if (changes.some(Boolean)) result = calculate();
      selected.clear();
      field("minDays").max = String(period);
      part("dates").textContent = day(result.startDate) + " – " + day(result.endDate) + " · Shopee + Lazada ไม่รวม Live";
      for (const button of root.querySelectorAll("[data-period]")) {
        button.setAttribute("aria-pressed", String(Number(button.dataset.period) === period));
      }
      part("cards").innerHTML = cards.map(([key, label, predicate]) => {
        const subset = result.items.filter(predicate);
        const complete = subset.length && subset.every(x => finite(x.profit));
        const total = complete ? subset.reduce((sum,x) => sum + x.profit,0) : null;
        return `<button type="button" data-card="${key}"><span>${label}</span><b>${integers.format(subset.length)} <small>SUP</small></b>
          <small class="${tone(total)}">${complete ? sign(total) + " บาท" : subset.length ? "รวมกำไรไม่ได้" : "—"}</small></button>`;
      }).join("");
      const notices = [`กำไรในการ์ดรวม ${period} วัน · SUP เดียวกันอาจอยู่หลายกลุ่ม`];
      if (result.missingDates.length) notices.push("ไม่มีข้อมูล " + result.missingDates.map(shortDate).join(", "));
      if (field("account").value || field("team").value || field("tag").value) notices.push("นับเฉพาะวันที่พบรายละเอียดตรงกับตัวกรอง");
      if (result.items.some(x => x.ambiguous)) notices.push("บางรายการแยกค่าคอมไม่ได้");
      if (result.items.length && !result.items.some(x=>finite(x.cpc))) notices.push("หากต้องการดู CPC ให้นำเข้าคลิกลิงก์พร้อมค่าแอด");
      part("notes").textContent = notices.join(" · ");
      applyFilters();
    }
    async function changePeriod(next) {
      if (pendingPeriod === next) return;
      pendingPeriod = null;
      const request = ++generation;
      const available = next * 2;
      part("message").textContent = "";
      if (next !== period && available > coverage && loadDays) {
        pendingPeriod = next;
        root.setAttribute("aria-busy","true");
        part("message").textContent = "กำลังโหลดข้อมูลย้อนหลังและช่วงเปรียบเทียบ…";
        try {
          const rows = await loadDays(endDate, available);
          if (request !== generation) return;
          if (!Array.isArray(rows)) throw Error("ไม่ได้รับข้อมูลจากคลาวด์");
          days = rows;
          coverage = available;
        } catch (error) {
          if (request === generation) part("message").textContent = `โหลดไม่สำเร็จ ยังแสดงช่วงเดิม ${period} วัน · ${error.message || error}`;
          return;
        } finally {
          if (request === generation) {
            pendingPeriod = null;
            root.removeAttribute("aria-busy");
          }
        }
        part("message").textContent = "";
      }
      root.removeAttribute("aria-busy");
      if (next === period) return;
      period = next;
      if (field("minDays").valueAsNumber > period) field("minDays").value = String(period);
      render();
    }

    function reset() {
      ++generation;
      pendingPeriod = null;
      selected.clear();
      days = endDate = result = filtered = expanded = null;
      root.removeAttribute("aria-busy");
      root.hidden = true;
      root.replaceChildren();
    }
    function show(input, end) {
      reset();
      days = input;
      coverage = Math.max(14, days.length);
      endDate = end;
      period = 7;
      card = "all";
      root.innerHTML = markup;
      render();
      root.hidden = false;
    }
    root.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!result || !button || button.disabled) return;
      const data = button.dataset;
      if (data.period) return changePeriod(Number(data.period));
      if (data.card) {
        card = data.card;
        field("status").value = "";
        applyFilters();
        return;
      }
      if (data.expand != null) {
        const x = filtered[Number(data.expand)];
        expanded = expanded === x ? null : x;
        const top = part("table").scrollTop;
        table();
        part("table").scrollTop = top;
        root.querySelector('[data-expand="' + data.expand + '"]').focus({ preventScroll: true });
        return;
      }
      switch (data.action) {
        case "close": reset(); onClose?.(); break;
        case "clear":
          card = "all";
          for (const key of ["account","team","tag","search","status"]) field(key).value = "";
          field("sort").value = "loss";
          render();
          break;
        case "export": if (selected.size) download(filtered.filter(x => selected.has(x)), result); break;
        case "next": case "prev":
          page += data.action === "next" ? 1 : -1;
          expanded = null;
          table();
          part("table").scrollTop = 0;
          break;
      }
    });
    root.addEventListener("input", event => {
      if (!result) return;
      const key = event.target.dataset.field;
      if (key === "search") applyFilters();
      if (key === "change" || key === "floor") simulation([...selected]);
    });
    root.addEventListener("change", event => {
      if (!result) return;
      const node = event.target;
      const key = node.dataset.field;
      if (node.dataset.index != null) {
        const item = filtered[Number(node.dataset.index)];
        if (node.checked) selected.add(item);
        else selected.delete(item);
        node.closest("tr").dataset.picked = String(node.checked);
        selection();
      } else if (key === "all") {
        selected.clear();
        if (node.checked) filtered.forEach(x => selected.add(x));
        table();
      } else if (key === "status" || key === "sort") {
        if (key === "status") card = "all";
        applyFilters();
      } else if (["account","team","tag","threshold","minDays"].includes(key)) {
        if (key === "threshold" || key === "minDays") {
          if (!finite(node.valueAsNumber) || !node.checkValidity()) node.value = key === "threshold" ? "1" : "3";
        }
        render();
      }
    });
    return { show, reset };
  }

  const api = { bind, filterItems, simulate, csv };
  if (typeof module === "object" && module.exports) module.exports = api;
  else host.AffInsightsPanel = api;
})(typeof globalThis === "object" ? globalThis : this);
