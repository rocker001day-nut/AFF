/* Browser-only fallback labels. Bind to a fresh subtree so closing discards all handlers. */
(function (root) {
  "use strict";
  const fields = [
    ["account", "บัญชีโฆษณา", "ชื่อหรือรหัสบัญชี", 100],
    ["team", "ทีม", "เช่น [NUT]", 40],
    ["tag", "ป้ายแคมเปญ", "เช่น {P}", 40]
  ];
  const key = s => String(s || "").trim().toLowerCase();

  function open({ el, names, selected = [], groups = new Map(), accounts = [], accountLabels = {},
    teams = [], tags = [], focus, onSave, onClose }) {
    const doc = el.ownerDocument;
    const box = doc.createElement("fieldset");
    box.className = "sg-editor";
    box.setAttribute("aria-label", "จัดกลุ่ม SUP");
    box.innerHTML = `
      <div class="sg-header"><strong>จัดกลุ่ม SUP</strong>
        <small>เติมเฉพาะช่องที่ขาดของ SUP ที่เลือกในทุกวัน จำไว้ในเบราว์เซอร์นี้โดยคงรายงานเดิมไว้</small></div>
      <div class="sg-grid">
        <div class="sg-picker">
          <input data-sg="search" type="search" placeholder="ค้นหา SUP หรือกลุ่มที่ตั้งไว้" aria-label="ค้นหา SUP ที่จะจัดกลุ่ม">
          <div class="sg-tools">
            <label><input type="checkbox" data-sg="all"> เลือกทั้งหมดที่ค้นพบ</label>
            <button type="button" data-sg="none">ยกเลิกการเลือก</button>
          </div>
          <div data-sg="list" role="group" aria-label="เลือก SUP เพื่อจัดกลุ่ม"><small data-sg="empty">ไม่พบ SUP ที่ตรงกัน</small></div>
          <strong data-sg="count" aria-live="polite"></strong>
        </div>
        <div class="sg-values">
          <small>เว้นว่างเพื่อคงค่าเดิม หรือติ๊กช่องที่ต้องการลบ</small>
          ${fields.map(([id,label,hint,limit]) => `<div class="sg-field">
            <label for="sg-${id}">${label}</label>
            <label class="sg-remove"><input type="checkbox" data-sg-clear="${id}" aria-label="ลบ${label}ที่ตั้งเอง"> ลบค่าที่ตั้งเอง</label>
            <input id="sg-${id}" data-sg="${id}" list="sg-list-${id}" maxlength="${limit}" type="text" autocomplete="off" placeholder="${hint}">
            <datalist id="sg-list-${id}"></datalist>
          </div>`).join("")}
        </div>
      </div>
      <div class="sg-buttons">
        <span role="alert" data-sg="error"></span>
        <button type="button" data-sg="cancel">ยกเลิก</button>
        <button type="button" data-sg="save">บันทึกกลุ่ม</button>
      </div>`;
    const get = id => box.querySelector('[data-sg="' + id + '"]');
    const clear = id => box.querySelector('[data-sg-clear="' + id + '"]');
    const choices = { account: accounts, team: teams, tag: tags };
    const accountLabel = id => Object.hasOwn(accountLabels,id) && accountLabels[id] && accountLabels[id] !== id
      ? accountLabels[id] + " · " + id : id;
    for (const [id] of fields) {
      const list = box.querySelector("#sg-list-" + id);
      for (const value of choices[id]) {
        const option = doc.createElement("option");
        option.value = value;
        if (id === "account") option.label = accountLabel(value);
        list.append(option);
      }
      clear(id).onchange = () => { get(id).disabled = clear(id).checked; };
    }

    const chosen = new Set(selected.map(key));
    const list = get("list"), search = get("search"), all = get("all"), error = get("error");
    const items = names.map(name => {
      const row = doc.createElement("label"), input = doc.createElement("input");
      input.type = "checkbox";
      input.value = name;
      input.checked = chosen.has(key(name));
      const text = doc.createElement("span");
      text.textContent = name;
      const {account,team,tag} = groups.get(key(name)) || {};
      const labels = [account && accountLabel(account), team && "[" + team + "]", tag && "{" + tag + "}"].filter(Boolean);
      if (labels.length) {
        const hint = doc.createElement("small");
        hint.textContent = labels.join(" · ");
        text.append(hint);
      }
      row.append(input,text);
      list.append(row);
      return {input,row,keywords:key([name,...labels].join(" "))};
    });
    function update() {
      const visible = items.filter(item => !item.row.hidden);
      const count = visible.filter(item => item.input.checked).length;
      const total = items.filter(item => item.input.checked).length;
      all.checked = count > 0 && count === visible.length;
      all.indeterminate = count > 0 && count < visible.length;
      all.disabled = !visible.length;
      get("empty").hidden = !!visible.length;
      get("count").textContent = "เลือก " + total + " จาก " + items.length + " SUP" +
        (total > count ? " · นอกผลค้นหา " + (total-count) + " SUP" : "");
      error.textContent = "";
    }
    list.onchange = update;
    all.onchange = () => {
      for (const item of items) if (!item.row.hidden) item.input.checked = all.checked;
      update();
    };
    search.oninput = () => {
      const term = key(search.value);
      for (const item of items) item.row.hidden = !item.keywords.includes(term);
      list.scrollTop = 0;
      update();
    };
    get("none").onclick = () => {
      for (const item of items) item.input.checked = false;
      update();
    };
    get("cancel").onclick = () => onClose();
    get("save").onclick = async () => {
      const targets = items.filter(item => item.input.checked).map(item => item.input.value);
      if (!targets.length) {
        error.textContent = "เลือก SUP อย่างน้อย 1 รายการ";
        search.focus();
        return;
      }
      const patch = {};
      for (const [id,label,,limit] of fields) {
        if (clear(id).checked) { patch[id] = ""; continue; }
        let value = get(id).value.trim();
        if (!value) continue;
        if (id === "team") value = value.replace(/^\[(.*)\]$/, "$1").trim().toUpperCase();
        if (id === "tag") value = value.replace(/^\{(.*)\}$/, "$1").trim().toUpperCase();
        if (!value || value.length > limit || (id !== "account" && /[\[\]{}]/.test(value))) {
          error.textContent = "ตรวจสอบ" + label + " อีกครั้ง ระบุชื่อเดียวไม่เกิน " + limit + " ตัวอักษร";
          get(id).focus();
          return;
        }
        patch[id] = value;
      }
      if (!Object.keys(patch).length) {
        error.textContent = "กรอกข้อมูลหรือติ๊กช่องลบอย่างน้อย 1 ช่อง";
        return;
      }
      box.disabled = true;
      error.textContent = "";
      try { await onSave(targets, patch); }
      catch (e) { error.textContent = e?.message || "บันทึกกลุ่มไม่สำเร็จ กรุณาลองอีกครั้ง"; }
      finally { box.disabled = false; }
    };
    el.replaceChildren(box);
    el.hidden = false;
    update();
    (fields.some(([id]) => id === focus) ? get(focus) : search).focus({preventScroll:true});
    el.scrollIntoView?.({block:"nearest"});
  }
  root.AffSupGroupEditor = { open };
})(typeof globalThis === "object" ? globalThis : this);
