/* Read, preview and recheck a Meta report before changing any daily sales data. */
(function (root) {
  "use strict";
  const engine = typeof module === "object" && module.exports ? require("./meta-import") : root.AffMetaImport;
  const norm = name => String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  const baht = new Intl.NumberFormat("th-TH", { style:"currency",currency:"THB" });
  const money = n => baht.format(n);
  const signed = n => (n > 0 ? "+" : "") + money(n);
  function plan(parsed, snapshot, mode, fingerprint) {
    const warnings = new Set(), changes = [], details = [];
    let before = 0, after = 0, matched = 0, created = 0;
    for (const [date,parts] of parsed.byDate) {
      const current = snapshot.get(date);
      if (!Array.isArray(current)) throw Error("ยังตรวจยอดวันที่ " + date + " ไม่ได้");
      const result = engine.merge(current,parts,{mode});
      before += result.before;
      after += result.after;
      matched += result.matched;
      created += result.created;
      for (const warning of result.warnings) warnings.add(warning);
      const prior = new Map(current.map(row => [norm(row.name),row]));
      const affected = new Set(parts.map(part=>norm(part.sup)));
      for (const row of result.rows) {
        const name = norm(row.name);
        if (!affected.has(name)) continue;
        const old = prior.get(name);
        const accounts = new Set(row._metaAds.map(p=>p.accountName || p.account || "ไม่ระบุ"));
        details.push({date,name:row.name,accounts:[...accounts].join(", "),before:Number(old?.adCost||0),after:row.adCost});
      }
      if (fingerprint(current) !== fingerprint(result.rows)) changes.push({date,rows:result.rows});
    }
    return {mode,before,after,matched,created,warnings:[...warnings],changes,details};
  }

  async function run({file,parsed,readDays,saveDay,review,guard,fingerprint}) {
    const dates = [...parsed.byDate.keys()];
    if (!dates.length) throw Error("ไม่พบยอดค่าแอดรายวัน");
    guard();
    const snapshot = await readDays(dates);
    guard();
    const plans = {};
    for (const mode of ["merge","replace"]) {
      try { plans[mode] = plan(parsed,snapshot,mode,fingerprint); }
      catch (error) { plans[mode] = {error:error.message}; }
    }
    if (plans.merge.error && plans.replace.error) throw Error(plans.replace.error);
    const mode = await review({file,parsed,plans,dates});
    guard();
    if (!mode) return {cancelled:true,keepFile:true};
    const chosen = plans[mode];
    if (!["merge","replace"].includes(mode) || chosen.error) throw Error("กรุณาตรวจวิธีรวมค่าแอดอีกครั้ง");
    const changedDates = chosen.changes.map(c=>c.date);
    if (changedDates.length) {
      // Re-read via the versioned cache so another device's change can cancel the entire preview.
      const fresh = await readDays(dates);
      guard();
      for (const date of dates) {
        if (fingerprint(fresh.get(date)) !== fingerprint(snapshot.get(date))) {
          throw Error("ยอดวันที่ " + date + " เปลี่ยนระหว่างตรวจไฟล์ กรุณาตรวจอีกครั้ง");
        }
      }
      let saved = 0;
      for (const {date,rows} of chosen.changes) {
        try {
          guard();
          await saveDay(date,rows);
          saved++;
        } catch(error) {
          throw Error((saved ? "บันทึกแล้ว " + saved + " วัน · " : "") + "วันที่ " + date + " ยังไม่ยืนยัน · " + (error.message || error));
        }
      }
    }
    return {dates,changedDates,totalAds:parsed.total,totalSupGroups:chosen.created+chosen.matched,skipped:parsed.skipped};
  }

  function show(dialog,{file,parsed,plans,dates}) {
    const node = key => dialog.querySelector("[data-meta-"+key+"]");
    const showText = (key,text) => { node(key).textContent = text; };
    const all = [...parsed.byDate.values()].flat();
    const accounts = new Set(all.map(part=>part.accountName || part.account || "ไม่ระบุบัญชี"));
    const clicks = all.filter(part=>Number.isFinite(part.clicks)).length;
    const days = dates.length === 1 ? dates[0] : dates[0] + " ถึง " + dates.at(-1);
    showText("file", file.name);
    showText("dates", days + " · " + dates.length + " วัน · คอลัมน์ค่าแอด " + parsed.spendLetter);
    showText("total", money(parsed.total));
    showText("accounts", [...accounts].join(" · "));
    showText("coverage", "มีข้อมูลคลิกลิงก์ " + clicks + "/" + all.length + " รายการ · ข้าม " + parsed.skipped + " แถว");
    const options = [...dialog.querySelectorAll("input[name=metaMode]")];
    for (const input of options) {
      const p = plans[input.value];
      input.disabled = !!p.error;
      input.checked = !p.error && input.value === "merge";
      showText(input.value,p.error || (money(p.before) + " → " + money(p.after) + " (" + signed(p.after-p.before) + ")"));
    }
    const update = () => {
      const p = plans[options.find(input=>input.checked)?.value];
      const warnings = [...parsed.warnings,...(p?.warnings || [])];
      showText("warnings", warnings.join("\n"));
      node("warnings").hidden = warnings.length === 0;
      node("accept").disabled = !p;
      node("accept").className = "btn " + (p?.mode === "replace" ? "danger" : "upload");
      showText("accept", !p ? "เลือกวิธีบันทึก" : !p.changes.length ? "เสร็จสิ้น · ยอดตรงกัน" :
        p.mode === "replace" ? "ยืนยันแทนที่ทุกบัญชี" : "ยืนยันรวมค่าแอด");
      const chosen = p || plans.replace;
      showText("summary", "ตรงกับยอดเดิม " + chosen.matched + " · เพิ่มใหม่ " + chosen.created + " · เปลี่ยน " + chosen.changes.length + " วัน");
      const body = node("rows");
      body.replaceChildren();
      for (const d of chosen.details) {
        const row = body.insertRow();
        for (const value of [d.date,d.name,d.accounts,money(d.before),money(d.after),signed(d.after-d.before)]) {
          row.insertCell().textContent = value;
        }
      }
    };
    dialog.onchange = update;
    update();
    dialog.returnValue = "";
    return new Promise(resolve => {
      dialog.addEventListener("close", () => {
        const choice = options.find(input=>input.checked && !input.disabled)?.value;
        dialog.onchange = null;
        node("rows").replaceChildren();
        for (const key of ["file","accounts","summary","dates","coverage","total","warnings","merge","replace"]) showText(key,"");
        resolve(dialog.returnValue === "confirm" ? choice : null);
      }, {once:true});
      dialog.showModal();
    });
  }
  const api = {plan,run,show};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AffMetaReview = api;
})(typeof globalThis==="object"?globalThis:this);
