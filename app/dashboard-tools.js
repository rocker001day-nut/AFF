/* Dashboard-only actions. No timers, remote credentials or ad mutations. */
(function(root) {
  "use strict";
  const { groupDay } = typeof module === "object" && module.exports ? require("./sup-insights") : root.AffSupInsights;
  const daysEnding = (end,count) => Array.from({length:count},(_,i) =>
    new Date(Date.parse(end+"T00:00:00Z") - 86400000*(count-i-1)).toISOString().slice(0,10));
  const fmt = new Intl.NumberFormat("th-TH",{maximumFractionDigits:2,minimumFractionDigits:2});
  const money = value => value == null ? "—" : fmt.format(value);
  const pct = n => n == null ? "—" : fmt.format(n)+"%";
  const key = s => String(s || "").trim().toLowerCase();

  // A SUP may contribute costs to several accounts. Never divide a shared commission by guesswork.
  function summarize(rows, dimension, splitSupName, labels) {
    const groups = new Map(), sources = new Map(), seen = new Map();
    for (const [sup, total] of groupDay(rows, splitSupName, labels).buckets) {
      if (sup === "live สด" || (!total.income && !total.spend && total.parts.every(p => p.untracked))) continue;
      const source = {income:total.income,segments:new Map()};
      sources.set(sup,source);
      for (const part of total.parts) {
        const id = key(part[dimension]);
        const name = !id ? "ไม่ระบุ" : dimension === "team" ? "["+part.team+"]" :
          part.accountName && part.accountName !== part.account ? part.accountName+" · "+part.account : part.account;
        if (!groups.has(id)) groups.set(id,{id,name,spend:0,income:0,count:0,shared:0,
          clicks:0,budget:0,active:0,paused:0,unknown:0});
        const group = groups.get(id);
        source.segments.set(id,group);
        group.spend += Number(part.spend);
        if (part.manual) group.manual = true;
        if (group.clicks !== null) group.clicks = Number.isFinite(part.clicks) ? group.clicks+part.clicks : null;
        const status = key(part.status);
        const identity = key(part.campaignId);
        if (!identity || part.unverifiedAccount || !key(part.account) || seen.has(identity)) {
          if (seen.has(identity)) seen.get(identity).budget = null;
          group.unknown++;
          group.budget = null;
          continue;
        }
        seen.set(identity,group);
        if (/^(active|running|เปิด|เปิดใช้งาน|กำลังใช้งาน|กำลังแสดงผล)$/.test(status)) {
          group.active++;
          if (group.budget !== null) group.budget = part.budget>0 ? group.budget+part.budget : null;
        } else if (/^(paused|inactive|off|ปิด|หยุดชั่วคราว|ปิดอยู่|ปิดใช้งาน)$/.test(status)) group.paused++;
        else { group.unknown++; group.budget = null; }
      }
    }
    for (const [sup,source] of sources) {
      for (const group of source.segments.values()) {
        group.count++;
        if (source.segments.size > 1 || !group.id || sup === "ไม่ระบุ sup") {
          group.income = null;
          group.shared++;
        } else if (group.income !== null) group.income += source.income;
      }
    }
    return [...groups.values()].map(g=>({...g,profit:g.income==null?null:g.income-g.spend,
      roi:g.income!=null && g.spend>0 ? (g.income-g.spend)/g.spend*100 : null,
      cpc:g.clicks>0?g.spend/g.clicks:null})).sort((a,b)=>b.spend-a.spend);
  }

  function showBreakdown(el, days, end, splitSupName, labels) {
    const doc = el.ownerDocument;
    function add(parent,tag,text) {
      const element = doc.createElement(tag);
      if (text !== undefined) element.textContent = text;
      parent.appendChild(element);
      return element;
    }
    el.replaceChildren();
    const fields = add(el,"div");
    fields.className = "aff-breakdown-fields";
    const groupBy = add(fields,"select");
    groupBy.setAttribute("aria-label","วิธีสรุปค่าแอด");
    add(groupBy,"option","แยกตามบัญชี").value = "account";
    add(groupBy,"option","แยกตามทีม [ ]").value = "team";
    const date = add(fields,"select");
    date.setAttribute("aria-label","วันที่สรุปค่าแอด");
    const byDate = new Map(days.map(day=>[day.date,day.rows]));
    for (const day of [...byDate.keys()].sort().reverse()) add(date,"option",day).value = day;
    date.value = end;
    const status = add(fields,"span");
    const wrap = add(el,"div");
    wrap.className = "aff-preview-table";
    const table = add(wrap,"table");
    const head = add(add(table,"thead"),"tr");
    const first = add(head,"th");
    for (const name of ["SUP","ค่าแอด","กำไร","ROI","CPC","เปิด / พัก","งบต่อวัน","ต่างจากวันก่อน","ตรวจที่มา"]) add(head,"th",name);
    const body = add(table,"tbody");
    const note = add(el,"p");
    note.textContent = "ยอดตามรายงานของวันนั้น ไม่รวม Live · งบใช้เฉพาะแคมเปญที่มีรหัส สถานะ และงบรายวันชัดเจน หาก SUP ใช้ร่วมกันหรือไม่ระบุที่มา จะเว้นกำไรและ ROI ของกลุ่มไว้";
    function render() {
      const key = groupBy.value;
      first.textContent = key === "team" ? "ทีม" : "บัญชี";
      const prior = daysEnding(date.value,2)[0];
      const before = new Map(summarize(byDate.get(prior)||[],key,splitSupName,labels).map(g=>[g.id,g.budget]));
      const groups = summarize(byDate.get(date.value)||[],key,splitSupName,labels);
      body.replaceChildren();
      for(const group of groups) {
        const tr = body.insertRow();
        const diff = group.budget!=null && before.get(group.id)!=null ? group.budget - before.get(group.id) : null;
        for (const value of [group.name,group.count,money(group.spend),money(group.profit),pct(group.roi),money(group.cpc),
          group.unknown ? "—" : group.active+" / "+group.paused, money(group.budget),
          (diff>0?"+":"")+money(diff),group.shared ? group.shared+" SUP" : "—"]) tr.insertCell().textContent=value;
        if (group.profit !== null) tr.cells[3].className = group.profit>0?"aff-positive":group.profit<0?"aff-negative":"";
      }
      status.textContent = !groups.length ? "ไม่มีรายการวันนี้" : "ค่าแอดรวม " + money(groups.reduce((n,g)=>n+g.spend,0))+" บาท";
      if (groups.some(g=>g.manual)) status.textContent += " · รวมกลุ่มที่กำหนดเองในเครื่อง";
      if (groups.some(g=>!g.id)) status.textContent += " · ยอดเก่าที่ยังไม่มีที่มาจะแสดงในกลุ่มไม่ระบุ";
    }
    groupBy.onchange = date.onchange = render;
    render();
  }

  function bind({document,context,readRange,splitSupName}) {
    const el = id => document.getElementById(id);
    const area = el("insightsArea"), trigger = el("showInsights"), notice = el("insightsNotice");
    const breakdown = el("adBreakdown"), body = el("adBreakdownBody");
    const health = el("syncHealth");
    let indexed;
    try { indexed = root.indexedDB; } catch (_) { /* use temporary groups */ }
    const groupStore = root.AffSupGroups.create(indexed);
    let labels = new Map();
    let generation = 0, pending = false, history = [], sessionView = null;
    function clear() {
      generation++;
      pending = false;
      history = [];
      labels = new Map();
      sessionView = null;
      area.hidden = true;
      notice.hidden = true;
      body.replaceChildren();
      breakdown.open = false;
      trigger.setAttribute("aria-expanded","false");
      trigger.querySelector("span").textContent = "วิเคราะห์แอด";
    }
    function invalidate() {
      if (pending || !area.hidden) { panel.reset(); clear(); }
      notice.hidden = true;
    }
    function viewChanged(blocked) {
      if (blocked) invalidate();
      trigger.disabled = !!blocked;
    }
    function accountChanged() {
      invalidate();
      for(const dialog of [health, el("metaReview")]) if(dialog.open) dialog.close("cancel");
      el("healthContent").textContent = "";
      el("facebookAdAccount").value = el("facebookSpendColumn").value = "";
    }
    async function loadDays(end,count) {
      const version = generation;
      const state = context();
      const valid = () => {
        const now = context();
        return generation===version && now.visible && now.ready && now.view===sessionView &&
          now.owner===state.owner && now.end===end && sessionView?.endDate===end && sessionView.ownerId===now.owner;
      };
      if (!valid()) throw Error("กรุณาเลือกวันสิ้นสุดแล้วกดวิเคราะห์อีกครั้ง");
      const dates = daysEnding(end,count);
      const known = new Map([...history,...state.days].map(d=>[d.date,d]));
      const missing = dates.filter(date=>!known.has(date));
      if (missing.length) {
        const older = await readRange(missing[0],missing.at(-1),state.owner);
        if (!valid()) throw Error("ข้อมูลเปลี่ยนแล้ว กรุณากดวิเคราะห์อีกครั้ง");
        for (const d of older) if (!known.has(d.date)) known.set(d.date,d);
      }
      if (dates.some(date=>!Array.isArray(known.get(date)?.rows))) throw Error("ยังอ่านข้อมูลได้ไม่ครบช่วง กรุณาลองใหม่");
      history = dates.map(date=>known.get(date));
      if (breakdown.open) showBreakdown(body,history,end,splitSupName,labels);
      return history;
    }
    const panel = root.AffInsightsPanel.bind({root:el("insightsPanel"),splitSupName,loadDays,
      onImport(){
        const input = el("facebookAdsFile");
        input.closest("details").open = true;
        input.closest(".import-box").scrollIntoView({block:"center"});
        input.focus({preventScroll:true});
      },
      async saveGroups(names,patch){
        const version = generation, view = sessionView;
        if (!view || context().owner !== view.ownerId || context().view !== view)
          throw Error("บัญชีหรือวันที่เปลี่ยนไป กรุณาวิเคราะห์ใหม่");
        const result = await groupStore.update(view.ownerId,names,patch);
        if (generation !== version || view !== sessionView || context().owner !== view.ownerId)
          throw Error("เปลี่ยนบัญชีหรือปิดหน้าวิเคราะห์แล้ว");
        labels = result.groups;
        if (breakdown.open) showBreakdown(body,history,view.endDate,splitSupName,labels);
        return result;
      },
      onClose(){clear();trigger.focus({preventScroll:true});}});
    breakdown.addEventListener("toggle",()=>{
      if (breakdown.open && sessionView) showBreakdown(body,history,sessionView.endDate,splitSupName,labels);
    });
    trigger.addEventListener("click",async()=>{
      if (pending || !area.hidden) return invalidate();
      const state = context();
      if (!state.view || !state.ready) return;
      const version = ++generation;
      sessionView = state.view;
      pending = true;
      trigger.querySelector("span").textContent = "ยกเลิกการโหลด";
      notice.hidden = false;
      notice.textContent = "กำลังอ่านยอด 7 วันและช่วงก่อนหน้า…";
      try {
        const [days,local] = await Promise.all([loadDays(state.end,14),groupStore.load(state.owner)]);
        if (version!==generation) return;
        labels = local.groups;
        panel.show(days,state.end,local);
        area.hidden = false;
        notice.hidden = true;
        trigger.setAttribute("aria-expanded","true");
        trigger.querySelector("span").textContent = "ปิดผลวิเคราะห์";
        area.scrollIntoView({block:"start"});
      } catch(error) {
        if (version!==generation) return;
        clear();
        notice.hidden = false;
        notice.textContent = "ยังวิเคราะห์ไม่ได้ · " + (error.message || error);
      } finally { if (generation===version) pending=false; }
    });
    el("showSyncHealth").addEventListener("click",async()=>{
      const ctx = context(), content = el("healthContent");
      const row = (label,value) => {
        const p = document.createElement("p"), b = document.createElement("strong");
        p.textContent = label+" ";
        b.textContent = value;
        p.appendChild(b);
        content.appendChild(p);
        return b;
      };
      const size = n => (n/1048576).toLocaleString("th-TH",{maximumFractionDigits:2})+" MB";
      content.replaceChildren();
      row("สถานะ",ctx.owner ? (root.navigator.onLine ? "ออนไลน์" : "ออฟไลน์") : "เก็บในเครื่อง");
      row("คิวรอส่ง",ctx.pending+" วัน");
      row("ตรวจยอดกับคลาวด์ล่าสุดในหน้านี้",ctx.owner && ctx.view?.confirmedAt ?
        new Date(ctx.view.confirmedAt).toLocaleString("th-TH") : "ยังไม่ได้ยืนยัน");
      try {
        const local = root.localStorage;
        let bytes = 0;
        for(let i=0;i<local.length;i++) {
          const k=local.key(i);
          bytes += 2*(k.length+(local.getItem(k)||"").length);
        }
        row("localStorage โดยประมาณ",size(bytes));
      } catch (_) {row("localStorage","อ่านไม่ได้");}
      const usage = row("พื้นที่เว็บในเบราว์เซอร์","กำลังตรวจ…");
      row("ข้อมูลที่แสดงเป็นพื้นที่ของอุปกรณ์นี้ ส่วนพื้นที่ฐานข้อมูล Supabase ตรวจได้ในหน้า Usage ของโครงการ","");
      health.showModal();
      try {
        const estimate = await root.navigator.storage.estimate();
        usage.textContent = size(estimate.usage) + (estimate.quota ? " จาก "+size(estimate.quota) : "");
        if(estimate.quota && estimate.usage/estimate.quota>=0.8) usage.textContent+=" · พื้นที่ใกล้เต็ม";
      } catch (_) { usage.textContent = "เบราว์เซอร์ไม่รองรับ"; }
    });
    return {invalidate,accountChanged,viewChanged};
  }
  const api = {bind,summarize,daysEnding};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AffDashboardTools = api;
})(typeof globalThis==="object"?globalThis:this);
