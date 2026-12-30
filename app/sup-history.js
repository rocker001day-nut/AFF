/* Read-only daily history. Never derive a day from the merged range table. */
(function (root) {
  "use strict";
  const key = value => String(value || "").trim().toLowerCase();
  const baht = new Intl.NumberFormat("th-TH", {
    style: "currency", currency: "THB", signDisplay: "exceptZero"
  });
  const percent = new Intl.NumberFormat("th-TH", {
    style: "percent", signDisplay: "exceptZero", minimumFractionDigits: 2, maximumFractionDigits: 2
  });
  const dateLabel = new Intl.DateTimeFormat("th-TH-u-ca-gregory", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
  });

  function datesEnding(endDate, length) {
    const end = Date.parse(endDate + "T00:00:00Z");
    return Array.from({ length }, (_, i) => new Date(end - i * 86400000).toISOString().slice(0, 10));
  }

  function display(amount) {
    if (amount === null) return ["missing", "ไม่มีรายการ", "—"];
    if (!Number.isFinite(amount)) return ["unknown", "โหลดไม่ได้", "—"];
    // Round once, at the end of the day, even for sub-satang commissions.
    const cents = Math.round(Number((Math.abs(amount) * 100).toFixed(6))) * Math.sign(amount);
    if (!cents) return ["even", "เท่าทุน", baht.format(0)];
    return [cents > 0 ? "gain" : "loss", cents > 0 ? "กำไร" : "ขาดทุน", baht.format(cents / 100)];
  }

  function createSource({ readRange, splitSupName, calculate }) {
    let scope;
    let cache = new Map();
    const indexed = new WeakMap();

    function index(rows) {
      if (indexed.has(rows)) return indexed.get(rows);
      const totals = new Map();
      for (const row of rows) {
        const id = key(row.platform === "Live สด" ? "Live สด" : splitSupName(row.name).supId);
        if (!id) continue;
        // Aggregate before dividing so split campaigns use the full day's ad spend.
        const { profit, totalCost } = calculate(row);
        const day = totals.get(id) || { profit: 0, cost: 0 };
        day.profit += profit;
        day.cost += totalCost;
        totals.set(id, day);
      }
      indexed.set(rows, totals);
      return totals;
    }

    async function load(view, name, length) {
      const dates = datesEnding(view.endDate, length);
      const id = key(name);
      const next = JSON.stringify([view.ownerId, view.endDate, view.version]);
      if (scope !== next) {
        scope = next;
        cache = new Map();
      }
      // Current single-day edits or the original unmerged range always take precedence.
      const visible = new Map(view.days.map(day => [day.date, day.rows]));
      const missing = dates.filter(date => !visible.has(date) && !cache.has(date));
      if (missing.length) {
        // Share one range request between all SUPs, including during a fast hover change.
        const target = cache;
        const read = readRange(missing.at(-1), missing[0], view.ownerId).then(records => {
          const days = new Map(records.map(record => [record.record_date, record.data]));
          return new Map(missing.map(date => [date, index(days.get(date) || [])]));
        }).catch(() => {
          for (const date of missing) target.delete(date);
          return new Map();
        });
        for (const date of missing) cache.set(date, read.then(days => days.get(date)));
      }
      return Promise.all(dates.map(async date => {
        const totals = visible.has(date) ? index(visible.get(date)) : await cache.get(date);
        // No record, a genuine zero and a failed request are three different states.
        const day = totals?.get(id);
        if (!day) return { date, amount: totals ? null : undefined, roi: null };
        const amount = Number.isFinite(day.profit) ? day.profit : undefined;
        const roi = amount !== undefined && day.cost > 0 ? amount / day.cost : null;
        return { date, amount, roi };
      }));
    }
    return { load, clear() { cache = new Map(); } };
  }

  function bind(options) {
    const { rowsEl, panel, getView } = options;
    const source = createSource(options);
    const name = panel.querySelector("#historyName");
    const list = panel.querySelector(".history-list");
    const notice = panel.querySelector(".history-notice");
    const closeButton = panel.querySelector("[data-history-close]");
    const periods = panel.querySelectorAll("[data-days]");
    let active, enterTimer, leaveTimer;
    let length = 7;
    let revision = 0;

    function close(restoreFocus = false) {
      clearTimeout(enterTimer);
      clearTimeout(leaveTimer);
      revision++;
      const button = active?.button;
      active = null;
      panel.hidden = true;
      list.replaceChildren();
      name.textContent = "";
      button?.setAttribute("aria-expanded", "false");
      if (restoreFocus) button?.focus({ preventScroll: true });
    }

    function position() {
      if (!active) return;
      const rect = active.anchor.parentElement.getBoundingClientRect();
      const { innerWidth: w, innerHeight: h } = window;
      const width = panel.offsetWidth, height = panel.offsetHeight;
      const right = rect.right + 10, left = rect.left - width - 10;
      const beside = right + width <= w - 10 || left >= 10;
      const x = right + width <= w - 10 ? right : left >= 10 ? left : (w - width) / 2;
      const y = beside ? rect.top - 14 : rect.bottom + height + 16 < h
        ? rect.bottom + 6 : rect.top > height + 16 ? rect.top - height - 6 : (h - height) / 2;
      panel.style.left = Math.round(Math.max(10, Math.min(x, w - width - 10))) + "px";
      panel.style.top = Math.round(Math.max(10, Math.min(y, h - height - 10))) + "px";
    }

    function dayRow({ date, amount, roi }) {
      const [state, label, value] = display(amount);
      const item = document.createElement("li");
      item.className = state;
      const time = document.createElement("time");
      time.dateTime = date;
      time.textContent = dateLabel.format(new Date(date + "T00:00:00Z"));
      const status = document.createElement("span");
      status.textContent = label;
      const net = document.createElement("strong");
      net.textContent = value;
      const rate = document.createElement("b");
      rate.className = "history-roi";
      rate.textContent = Number.isFinite(roi) ? percent.format(roi) : "—";
      rate.setAttribute("aria-label", "ROI " + rate.textContent);
      if (roi === null && Number.isFinite(amount)) {
        rate.title = "ไม่มีค่าแอดสำหรับคำนวณ ROI";
        rate.setAttribute("aria-label", rate.title);
      }
      item.append(time, status, net, rate);
      return item;
    }

    async function render() {
      const view = getView();
      if (!active || !active.anchor.isConnected || !view || active.owner !== view.ownerId) return close();
      const endDate = view.endDate;
      const ticket = ++revision;
      const sup = active.input.value.trim();
      name.textContent = sup || "ยังไม่มีชื่อ SUP";
      for (const button of periods) button.setAttribute("aria-pressed", String(+button.dataset.days === length));
      notice.textContent = sup ? "กำลังโหลดยอดรายวัน…" : "กรอกชื่อ SUP ก่อนดูยอดย้อนหลัง";
      position();
      if (!sup) return;
      const days = await source.load(view, sup, length);
      if (ticket !== revision) return;
      const latest = getView();
      if (!latest || latest.ownerId !== active.owner || latest.endDate !== endDate ||
          !active.anchor.isConnected || active.input.value.trim() !== sup) return close();
      notice.textContent = days.some(day => day.amount === undefined)
        ? "โหลดยอดไม่ครบ กดช่วงวันเพื่อลองอีกครั้ง" : view.offline ? "กำลังแสดงยอดที่จำไว้ในเครื่อง" : "";
      list.replaceChildren(...days.map(dayRow));
      list.parentElement.scrollTop = 0;
      position();
    }

    function open(anchor, pinned) {
      if (!anchor.isConnected || (!pinned && active?.pinned)) return;
      const view = getView();
      if (!view) return;
      close();
      const button = anchor.querySelector("[data-sup-history]");
      const input = anchor.querySelector("[data-sup-id]");
      active = { anchor, button, input, pinned, owner: view.ownerId };
      button.setAttribute("aria-expanded", "true");
      panel.hidden = false;
      render();
    }
    function leave() {
      clearTimeout(enterTimer);
      clearTimeout(leaveTimer);
      if (!active?.pinned) leaveTimer = setTimeout(close, 180);
    }

    // Delegation keeps a large table at a constant listener count.
    rowsEl.addEventListener("pointerover", event => {
      if (event.pointerType !== "mouse" || active?.pinned) return;
      const anchor = event.target.closest(".sup-history-anchor");
      if (!anchor || anchor.contains(event.relatedTarget)) return;
      clearTimeout(leaveTimer);
      clearTimeout(enterTimer);
      if (anchor === active?.anchor || document.activeElement === anchor.querySelector("[data-sup-id]")) return;
      enterTimer = setTimeout(() => open(anchor, false), 240);
    });
    rowsEl.addEventListener("pointerout", event => {
      const anchor = event.target.closest(".sup-history-anchor");
      if (anchor && !anchor.contains(event.relatedTarget)) leave();
    });
    rowsEl.addEventListener("click", event => {
      const button = event.target.closest("[data-sup-history]");
      if (!button) return;
      if (button === active?.button && active.pinned) return close();
      if (button === active?.button) {
        clearTimeout(leaveTimer);
        active.pinned = true;
      } else open(button.closest(".sup-history-anchor"), true);
      if (active && event.detail === 0) closeButton.focus({ preventScroll: true });
    });
    rowsEl.addEventListener("input", event => {
      if (event.target.matches("[data-sup-id]")) {
        event.target.closest(".sup-history-anchor").querySelector("[data-sup-history]")
          .setAttribute("aria-label", "ดูยอดรายวัน " + event.target.value);
      }
      close();
    });
    panel.addEventListener("pointerenter", () => clearTimeout(leaveTimer));
    panel.addEventListener("pointerleave", leave);
    closeButton.addEventListener("click", () => close(true));
    for (const button of periods) button.addEventListener("click", () => {
      if (!active) return;
      active.pinned = true;
      length = Number(button.dataset.days);
      render();
    });
    document.addEventListener("pointerdown", event => {
      if (!panel.contains(event.target) && !event.target.closest("[data-sup-history]")) {
        clearTimeout(enterTimer);
        if (active) close();
      }
    });
    document.addEventListener("keydown", event => {
      if (active && event.key === "Escape") close(active.pinned);
    });
    document.addEventListener("focusin", event => {
      if (active && event.target !== active.button && !panel.contains(event.target)) close();
    });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", event => {
      if (!active || panel.contains(event.target)) return;
      if (active.pinned) position();
      else close();
    }, true);
    return {
      reset() { source.clear(); close(); },
      refresh() {
        source.clear();
        // A background refresh that leaves the row intact must not move a pinned list.
        if (active && !active.anchor.isConnected) close();
      }
    };
  }

  const api = { datesEnding, display, createSource, bind };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AffSupHistory = api;
})(typeof globalThis === "object" ? globalThis : this);
