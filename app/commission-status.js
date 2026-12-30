/* Optional report breakdown. Does not change imported amounts or order totals. */
(function (root) {
  "use strict";
  const buckets = ["approved","pending","cancelled","unknown","completed"];
  const text = value => String(value ?? "").trim();
  const key = value => text(value).toLowerCase().replace(/[\s_-]+/g,"");
  const keys = values => new Set(values.map(key));
  const headers = {
    commission: keys(["commission status","affiliate commission status","commission approval status",
      "สถานะค่าคอมมิชชั่น","สถานะค่าคอมมิชชัน","สถานะคอมมิชชั่น","สถานะคอมมิชชัน","สถานะค่าตอบแทน","สถานะค่าคอม"]),
    payout: keys(["payout status","commission payment status","affiliate payment status","commission payout status",
      "สถานะการจ่ายค่าคอมมิชชั่น","สถานะการจ่ายค่าคอมมิชชัน","สถานะการจ่ายค่าตอบแทน","สถานะการจ่ายเงิน"]),
    order: keys(["order status","purchase status","สถานะคำสั่งซื้อ","สถานะการสั่งซื้อ","สถานะออเดอร์"])
  };
  const approved = keys(["approved","validated","confirmed","paid","paid out","อนุมัติ","อนุมัติแล้ว",
    "ได้รับอนุมัติ","ผ่านการอนุมัติ","ยืนยันแล้ว","จ่ายแล้ว","จ่ายเงินแล้ว","ชำระแล้ว","ชำระเงินแล้ว"]);
  const pending = keys(["pending","processing","pending approval","pending validation","pending payment","under review",
    "รออนุมัติ","รอการอนุมัติ","รอตรวจสอบ","รอการตรวจสอบ","รอดำเนินการ","กำลังดำเนินการ","รอจ่าย","รอการจ่ายเงิน","รอชำระเงิน"]);
  const cancelled = keys(["cancelled","canceled","refunded","returned","reversed","void","voided","rejected","declined",
    "ยกเลิก","ยกเลิกแล้ว","ถูกยกเลิก","คืนเงิน","คืนเงินแล้ว","คืนสินค้า","คืนสินค้าแล้ว","ไม่อนุมัติ","ถูกปฏิเสธ","ปฏิเสธ"]);
  const completed = keys(["completed","complete","fulfilled","สำเร็จ","สำเร็จแล้ว","เสร็จสิ้น","เสร็จสมบูรณ์","คำสั่งซื้อสำเร็จ"]);

  function classify(kind,status) {
    if (cancelled.has(status)) return "cancelled";
    if (pending.has(status)) return "pending";
    // An order's payment by a buyer does not confirm the affiliate's commission.
    if (kind === "order") return completed.has(status) ? "completed" : "unknown";
    if (approved.has(status) || (kind === "payout" && completed.has(status))) return "approved";
    return "unknown";
  }
  function classifyRow(row, columns) {
    const results = columns.filter(c=>text(row[c.i])).map(c=>classify(c.kind,key(row[c.i])));
    const explicit = new Set(results.filter(bucket=>bucket!=="completed"));
    if (!explicit.size) return results.length ? "completed" : "unknown";
    return explicit.size === 1 ? [...explicit][0] : "unknown";
  }

  const add = (a,b) => Number((a+b).toFixed(10));
  function empty() {
    const zero = () => Object.fromEntries(buckets.map(k => [k,0]));
    return {...zero(), counts:zero()};
  }
  function combine(summaries) {
    const total = empty();
    for (const summary of summaries || []) {
      if (!summary) continue;
      for (const k of buckets) {
        if (Number.isFinite(summary[k])) total[k] = add(total[k],summary[k]);
        if (Number.isSafeInteger(summary.counts?.[k]) && summary.counts[k] > 0) total.counts[k] += summary.counts[k];
      }
    }
    return total;
  }

  function inspect(rows,{platform,parseDate,parseMoney,supColumn}) {
    if (platform !== "Shopee" && platform !== "Lazada") return null;
    const shopee = platform === "Shopee";
    const columns = [];
    let header = 0;
    for (; header < Math.min(10,rows.length); header++) {
      rows[header].forEach((v,i) => {
        const label = key(v);
        const kind = Object.keys(headers).find(k=>headers[k].has(label));
        if (kind) columns.push({kind,i});
      });
      if (columns.length) break;
    }
    if (!columns.length) return null;
    if (!Number.isInteger(supColumn) || supColumn < 0) {
      const sub = rows[header].findIndex(v=>key(v)==="subid1");
      supColumn = shopee ? 42 : sub < 0 ? 45 : sub;
    }
    const byDate = new Map(), total = empty();
    for (let i = header+1; i < rows.length; i++) {
      const row = rows[i];
      const date = parseDate(row[shopee ? 3 : 1]);
      if (!date) continue;
      const bucket = classifyRow(row,columns);
      const raw = row[shopee ? 30 : 22];
      if (!text(raw) && bucket !== "cancelled") continue;
      const amount = text(raw) ? parseMoney(raw) : 0;
      if (!Number.isFinite(amount)) continue;
      const sup = (text(row[supColumn]) || (shopee ? "Live สด" : "ไม่ระบุ SUP")).toLowerCase();
      if (!byDate.has(date)) byDate.set(date,new Map());
      const day = byDate.get(date);
      if (!day.has(sup)) day.set(sup,empty());
      for (const summary of [day.get(sup),total]) {
        summary[bucket] = add(summary[bucket],amount);
        summary.counts[bucket]++;
      }
    }
    return {byDate,total};
  }
  const api = {inspect,combine};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AffCommissionStatus = api;
})(typeof globalThis === "object" ? globalThis : this);
