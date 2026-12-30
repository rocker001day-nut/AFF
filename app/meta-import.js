/* Meta Ads reports. Read one day per row and keep account/campaign provenance. */
(function (root) {
  "use strict";
  const text = value => String(value ?? "").trim();
  const key = value => text(value).toLowerCase().replace(/\s+/g, " ");
  const add = (a,b) => Number((a + b).toFixed(10));
  const sum = (rows,field) => rows.reduce((n,r) => add(n, Number(r[field] || 0)), 0);

  // Match whole headings only. A cost per action is never the amount spent.
  const names = {
    date: ["day","date","วัน","วันที่","วันรายงาน","วันที่รายงาน"],
    start: ["reporting starts","reporting start","date start","start date","เริ่มการรายงาน","วันที่เริ่มรายงาน","วันที่เริ่มต้นการรายงาน","วันที่เริ่มการรายงาน","การรายงานเริ่มต้น"],
    end: ["reporting ends","reporting end","date stop","end date","สิ้นสุดการรายงาน","วันที่สิ้นสุดรายงาน","วันที่สิ้นสุดการรายงาน","การรายงานสิ้นสุด"],
    campaign: ["campaign name","campaign","ชื่อแคมเปญ","แคมเปญ"],
    campaignId: ["campaign id","รหัสแคมเปญ","id แคมเปญ","หมายเลขแคมเปญ"],
    account: ["account id","ad account id","รหัสบัญชีโฆษณา","รหัสบัญชี","id บัญชีโฆษณา","หมายเลขบัญชีโฆษณา"],
    accountName: ["account name","ad account name","ชื่อบัญชีโฆษณา","ชื่อบัญชี","บัญชีโฆษณา","ad account","account"],
    spend: ["amount spent","spend","ad spend","total spend","ยอดใช้จ่าย","ยอดเงินที่ใช้จ่าย","จำนวนเงินที่ใช้จ่าย","จำนวนเงินที่ใช้จ่ายไป","จำนวนเงินที่ใช้ไป","จำนวนเงินที่ใช้","เงินที่ใช้","เงินที่ใช้ไป","ค่าใช้จ่าย","ค่าแอด"],
    clicks: ["link clicks","inline link clicks","การคลิกลิงก์","คลิกลิงก์","จำนวนคลิกลิงก์","จำนวนการคลิกลิงก์","การคลิกที่ลิงก์"],
    impressions: ["impressions","อิมเพรสชัน","อิมเพรสชั่น","การแสดงผล","จำนวนครั้งที่แสดงผล"],
    budget: ["campaign daily budget","daily budget","งบประมาณรายวัน","งบรายวัน","งบประมาณรายวันของแคมเปญ","งบประมาณแคมเปญรายวัน"],
    campaignBudget: ["campaign budget","งบประมาณแคมเปญ","งบประมาณของแคมเปญ"],
    budgetType: ["campaign budget type","budget type","ประเภทของงบประมาณแคมเปญ","ประเภทงบประมาณแคมเปญ","ประเภทงบประมาณ"],
    status: ["campaign delivery","campaign status","delivery","status","สถานะแคมเปญ","สถานะของแคมเปญ","การนำส่งแคมเปญ","การนำส่ง","สถานะ"]
  };
  function header(value) {
    return key(value).replace(/_/g," ").replace(/\s*(?:\((?:thb|บาท|฿)\)|thb|บาท|฿)$/, "").trim();
  }
  function headings(rows) {
    let result = { index:-1, fields:[], score:0 };
    rows.slice(0,20).forEach((row,index) => {
      const fields = row.map(header);
      const score = Object.entries(names).reduce((total,[field,aliases]) =>
        total + (fields.some(name => aliases.includes(name)) ? field === "spend" ? 5 : 1 : 0),0);
      if (score > result.score && score >= 2) result = { index, fields, score };
    });
    return result;
  }
  function detectSpendColumn(rows) {
    const matches = headings(rows).fields.flatMap((name,i) => names.spend.includes(name) ? [i] : []);
    return matches.length === 1 ? matches[0] : -1;
  }
  function letterAt(index) {
    let result = "";
    for (let n=index+1; n>0; n=Math.floor((n-1)/26)) result = String.fromCharCode(65+(n-1)%26)+result;
    return result;
  }
  function resolveColumns(rows, override) {
    const { fields, index } = headings(rows);
    const columns = {};
    for (const [field,aliases] of Object.entries(names)) {
      columns[field] = fields.findIndex(name => aliases.includes(name));
    }
    const manual = text(override).toUpperCase();
    if (manual && !/^[A-Z]{1,3}$/.test(manual)) throw Error("ระบุคอลัมน์ค่าแอดเป็นตัวอักษร เช่น D หรือ AE");
    columns.spend = manual
      ? [...manual].reduce((n,c) => n*26+c.charCodeAt(0)-64,0)-1 : detectSpendColumn(rows);
    if (columns.spend < 0) throw Error("ไม่พบคอลัมน์ค่าแอดที่ชัดเจน กรุณาเลือกคอลัมน์ Amount spent เอง");
    const spendHeader = fields[columns.spend] || "";
    if (/(?:\b(?:cost per|cpc|cpm|cpa|ctr|roas|clicks)\b|ต้นทุนต่อ|ค่าใช้จ่ายต่อ|ราคาต่อ|คลิก)/.test(spendHeader)) {
      throw Error("คอลัมน์นี้เป็นต้นทุนต่อหน่วย กรุณาเลือกยอดใช้จ่ายรวม Amount spent");
    }
    if (/\([a-z]{3}\)$/i.test(spendHeader)) throw Error("กรุณาใช้รายงานค่าแอดสกุลเงินบาท (THB)");
    if (Object.keys(columns).some(field => field !== "spend" && columns[field] === columns.spend)) {
      throw Error("คอลัมน์ที่เลือกไม่ใช่ยอดใช้จ่ายรวม กรุณาตรวจคอลัมน์ Amount spent");
    }
    if (columns.date < 0) columns.date = columns.start >= 0 ? columns.start : 0;
    if (columns.campaign < 0) columns.campaign = 2;
    if (columns.spend === columns.campaign || columns.spend === columns.date) throw Error("คอลัมน์ค่าแอดซ้ำกับวันที่หรือชื่อแคมเปญ");
    return { columns, headerIndex:index };
  }

  function number(value, parseMoney, count=false) {
    const clean = text(value).replace(/(?:THB|บาท|฿|\s)/gi,"");
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(clean)) return null;
    const n = parseMoney(value);
    return Number.isFinite(n) && n >= 0 && (!count || Number.isSafeInteger(n)) ? n : null;
  }
  function identifier(value) {
    if ((typeof value === "number" && !Number.isSafeInteger(value)) || /^\d+(?:\.\d+)?e[+-]?\d+$/i.test(text(value))) {
      throw Error("รหัสบัญชีหรือแคมเปญอาจถูกปัดเศษ กรุณาส่งออกเป็น CSV พร้อมรหัสเต็ม");
    }
    return text(value).replace(/^'(\d+)$/, "$1");
  }
  function identity(p) {
    return JSON.stringify([key(p.account),p.campaignId ? "id" : "name",key(p.campaignId || p.campaign)]);
  }
  function parse(rows, {spendColumn,account,parseDate,parseMoney,extractSup}) {
    const {columns:c, headerIndex} = resolveColumns(rows, spendColumn);
    const days = new Map();
    const warnings = [];
    const skippedRows = [];
    let total = 0, repeated = 0, missingAccount = false, zeroes = 0;
    rows.forEach((row,i) => {
      if (i <= headerIndex || !row.some(v => text(v))) return;
      const spend = number(row[c.spend],parseMoney);
      const date = parseDate(row[c.date]);
      const campaign = text(row[c.campaign]);
      const tag = /\{p\}/i.test(campaign) ? "P" : "";
      const team = text(campaign.match(/\[([^\]]+)\]/)?.[1]).toUpperCase();
      const sup = text(extractSup(campaign.replace(/\{p\}/ig,"").replace(/^(?:\s*\[[^\]]+\]\s*)+/,"").trim()));
      if (spend === null || !/^\d{4}-\d\d-\d\d$/.test(date) || !sup ||
          /^(?:(?:grand )?totals?|results? for|ทั้งหมด|ผลลัพธ์สำหรับ|รวม(?:ทั้งหมด|ทั้งสิ้น)?)(?:\s|$)/i.test(campaign)) {
        skippedRows.push(i+1);
        return;
      }
      const range = text(row[c.date]).match(/\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/g);
      if ((range?.length > 1 && parseDate(range.at(-1)) !== date) ||
          (c.end >= 0 && c.date === c.start && text(row[c.end]) && parseDate(row[c.end]) !== date)) {
        throw Error("รายงานมีหลายวันรวมในแถวเดียว กรุณาแยกรายงาน Facebook ตามวัน");
      }
      const accountName = text(row[c.accountName]);
      const owner = identifier(row[c.account]) || accountName || text(account);
      if (!owner) missingAccount = true;
      const budgetType = key(row[c.budgetType]);
      const daily = /^(?:daily|daily budget|รายวัน|ต่อวัน|งบประมาณรายวัน)$/.test(budgetType);
      const budgetIndex = c.budget >= 0 ? c.budget : daily ? c.campaignBudget : -1;
      const part = {
        sup, account:owner, ...(accountName && owner !== accountName ? {accountName} : {}),
        team, tag, campaignId:identifier(row[c.campaignId]), campaign, spend,
        clicks:number(row[c.clicks],parseMoney,true), impressions:number(row[c.impressions],parseMoney,true),
        budget:number(row[budgetIndex],parseMoney), status:text(row[c.status])
      };
      total = add(total,spend);
      if (!spend) zeroes++;
      if (!days.has(date)) days.set(date,new Map());
      const day = days.get(date);
      const id = identity(part);
      const prior = day.get(id);
      if (prior) {
        if (key(prior.campaign) !== key(part.campaign)) throw Error("พบรหัสแคมเปญเดียวกันหลายชื่อในวันเดียวกัน กรุณาตรวจไฟล์");
        repeated++;
        prior.spend = add(prior.spend,spend);
        for (const field of ["clicks","impressions"]) {
          prior[field] = prior[field] === null || part[field] === null ? null : prior[field]+part[field];
        }
        if (prior.budget !== part.budget) prior.budget = null;
        if (prior.status !== part.status) prior.status = "";
      } else day.set(id,part);
    });
    if (!days.size) throw Error("ไม่พบค่าแอดที่ใช้ได้ กรุณาตรวจวันที่ ชื่อแคมเปญ และคอลัมน์ยอดใช้จ่าย");
    if (skippedRows.length) warnings.push("ข้าม "+skippedRows.length+" แถวที่อ่านไม่ได้หรือเป็นยอดรวม เช่น แถว "+skippedRows.slice(0,5).join(", "));
    if (missingAccount) warnings.push("ไม่มีบัญชีโฆษณาบางรายการ โปรดกรอกชื่อบัญชีเพื่อแยกไฟล์ที่ใช้ SUP ร่วมกัน");
    if (repeated) warnings.push("พบแคมเปญซ้ำในวันเดียวกัน "+repeated+" แถว ระบบบวกค่าแอดภายในไฟล์ โปรดตรวจยอดรวม");
    if (zeroes) warnings.push("มีค่าแอด 0 บาท "+zeroes+" แถว ยอดที่ตรงกันจะถูกปรับเป็นศูนย์ด้วย");
    const byDate = new Map([...days.keys()].sort().map(date => [date,[...days.get(date).values()]]));
    return {byDate, warnings, skipped:skippedRows.length,total,columns:c,spendLetter:letterAt(c.spend),missingAccount};
  }

  function sameCampaign(a,b) {
    if (a.campaignId && b.campaignId) return a.campaignId === b.campaignId;
    if (key(a.campaign) !== key(b.campaign)) return false;
    if (key(a.account) === key(b.account)) return true;
    return !!(a.accountName && key(a.accountName) === key(b.account) || b.accountName && key(b.accountName) === key(a.account));
  }

  function combine(sup, prior, incoming) {
    const updated = prior.slice();
    for (const part of incoming) {
      const matches = prior.filter(p => sameCampaign(p,part));
      if (matches.length > 1) throw Error("พบหลายแคมเปญชื่อเดียวกัน กรุณาเพิ่มรหัสแคมเปญในไฟล์ "+sup);
      const old = matches[0];
      if (old) {
        if (old.campaignId && part.campaignId && old.account && part.account &&
            key(old.account) !== key(part.account) && key(old.accountName) !== key(part.account) &&
            key(part.accountName) !== key(old.account)) throw Error("บัญชีไม่ตรงกับรหัสแคมเปญเดิม "+sup);
        const at = updated.indexOf(old);
        if (at < 0) throw Error("หลายแถวตรงกับค่าแอดเดิม กรุณาตรวจรหัสแคมเปญ "+sup);
        const useOldId = old.accountName && key(old.accountName) === key(part.account);
        updated[at] = {...part, campaignId:part.campaignId || old.campaignId,
          account:useOldId || !part.account ? old.account : part.account,
          ...(old.accountName && !part.accountName ? {accountName:old.accountName} : {})};
      } else {
        if (prior.some(p => (!p.account || !part.account) && (!p.campaignId || !part.campaignId))) {
          throw Error("แยกบัญชีของ "+sup+" ไม่ได้ กรุณาระบุชื่อบัญชีหรือแทนที่ด้วยรายงานที่ครบทุกบัญชี");
        }
        updated.push(part);
      }
    }
    return updated;
  }

  function merge(rows, parts, {mode="merge"}={}) {
    if (mode !== "merge" && mode !== "replace") throw Error("กรุณาเลือกวิธีนำเข้าค่าแอด");
    const output = rows.map(row => ({...row}));
    const bySup = new Map(), priorOwners = new Map(), ambiguous = new Set();
    for (const row of output) {
      const sup = key(row.name);
      if (bySup.has(sup)) ambiguous.add(sup);
      bySup.set(sup,row);
      for (const part of row._metaAds || []) {
        if (part.campaignId) priorOwners.set(part.campaignId,sup);
      }
    }
    const groups = new Map(), ids = new Set();
    for (const part of parts) {
      const sup = key(part.sup);
      if (!sup || !text(part.campaign) || !Number.isFinite(part.spend) || part.spend < 0) throw Error("ข้อมูลค่าแอดไม่ครบ");
      if (ambiguous.has(sup)) throw Error("พบ SUP ซ้ำหลายแถว กรุณาตรวจชื่อก่อนนำเข้า "+sup);
      const id = part.campaignId ? "id:"+part.campaignId : identity(part);
      if (ids.has(id)) throw Error("พบแคมเปญซ้ำ กรุณาตรวจสอบบัญชีและรหัส "+sup);
      ids.add(id);
      if (part.campaignId && priorOwners.has(part.campaignId) && priorOwners.get(part.campaignId) !== sup) {
        throw Error("แคมเปญเดิมถูกเปลี่ยน SUP กรุณาตรวจสอบก่อนนำเข้า "+sup);
      }
      if (!groups.has(sup)) groups.set(sup,[]);
      groups.get(sup).push({...part});
    }
    let changed = 0, created = 0, replaced = 0;
    for (const [sup, incoming] of groups) {
      let row = bySup.get(sup);
      if (!row) {
        created++;
        row = {name:incoming[0].sup, platform:"ไม่มียอด", orders:0,shopeeIncome:0,lazadaIncome:0,adCost:0};
        output.push(row);
      }
      const prior = row._metaAds || [];
      if (mode === "merge" && Math.abs(sum(prior,"spend")-Number(row.adCost || 0)) > 0.000001) {
        throw Error("ค่าแอดเดิมของ "+row.name+" ไม่มีข้อมูลแยกบัญชีหรือถูกแก้ด้วยมือ กรุณาแทนที่ด้วยไฟล์ที่ครบทุกบัญชีของ SUP นี้");
      }
      if (mode === "replace" && (row.adCost || prior.length)) replaced++;
      const next = mode === "replace" ? incoming : combine(sup,prior,incoming);
      const spend = sum(next,"spend");
      if (row.adCost !== spend || JSON.stringify(prior) !== JSON.stringify(next)) changed++;
      row._metaAds = next;
      row.adCost = spend;
    }
    const warnings = replaced ? ["แทนที่ค่าแอดเดิมทุกบัญชีของ "+replaced+" SUP ที่ตรงกัน โปรดใช้เฉพาะไฟล์ที่มียอดครบ"] : [];
    return {rows:output, warnings, before:sum(rows,"adCost"), after:sum(output,"adCost"),
      changed, matched:groups.size-created, created};
  }
  const api = {parse,merge,detectSpendColumn};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AffMetaImport = api;
})(typeof globalThis === "object" ? globalThis : this);
