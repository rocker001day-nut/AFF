/* Optional labels for SUPs with missing attribution. Only names and labels live here. */
(function (root) {
  "use strict";
  const fields = ["account", "team", "tag"];
  const normalize = name => String(name ?? "").trim().toLowerCase();
  const copy = groups => new Map([...groups].map(([key, labels]) => [key, { ...labels }]));

  function open(factory) {
    return new Promise((resolve, reject) => {
      const request = factory.open("aff-sup-groups-v1", 1);
      let blocked = false;
      request.onupgradeneeded = () => request.result.createObjectStore("owners");
      request.onerror = () => reject(request.error);
      request.onblocked = () => { blocked = true; reject(Error("blocked")); };
      request.onsuccess = () => blocked ? request.result.close() : resolve(request.result);
    });
  }

  function create(indexedDB) {
    const cache = new Map(), unsaved = new Set();
    let queue = Promise.resolve();

    async function access(owner, edit) {
      const id = JSON.stringify(owner ?? null);
      let groups = cache.get(id) || new Map();
      let temporary = true, applied = false;
      // A failed save stays in memory. A later disk read must not replace that edit.
      if (indexedDB && !unsaved.has(id)) {
        let db;
        try {
          db = await open(indexedDB);
          await new Promise((resolve, reject) => {
            const tx = db.transaction("owners", edit ? "readwrite" : "readonly");
            tx.oncomplete = () => resolve();
            tx.onabort = tx.onerror = () => reject(tx.error);
            const store = tx.objectStore("owners");
            const read = store.get(id);
            // Read and modify in one transaction to preserve updates from other tabs.
            read.onsuccess = () => {
              try {
                groups = new Map(read.result);
                if (!edit) return;
                edit(groups);
                applied = true;
                if (groups.size) store.put([...groups], id);
                else store.delete(id);
              } catch (error) { tx.abort(); reject(error); }
            };
          });
          temporary = false;
        } catch (_) {
          // Use the latest known labels even when a write is rejected at commit time.
        } finally { db?.close(); }
      }
      if (temporary && edit) {
        if (!applied) edit(groups);
        unsaved.add(id);
      }
      cache.set(id, groups);
      return { groups: copy(groups), temporary };
    }

    function enqueue(owner, edit) {
      if (owner != null && (typeof owner !== "string" || !owner.trim())) {
        return Promise.reject(Error("กรุณาตรวจบัญชีผู้ใช้"));
      }
      const result = queue.then(() => access(owner, edit));
      queue = result.catch(() => {});
      return result;
    }
    function update(owner, names, patch) {
      const keys = new Set(Array.from(typeof names === "string" ? [names] : names, normalize).filter(Boolean));
      const changes = fields.filter(field => Object.hasOwn(patch, field) && patch[field] !== undefined)
        .map(field => [field, String(patch[field] ?? "").trim()]);
      if (!keys.size || !changes.length) return enqueue(owner);
      return enqueue(owner, groups => {
        for (const key of keys) {
          const labels = { ...groups.get(key) };
          for (const [field, value] of changes) {
            if (value) labels[field] = value;
            else delete labels[field];
          }
          if (Object.keys(labels).length) groups.set(key, labels);
          else groups.delete(key);
        }
      });
    }
    return { load: owner => enqueue(owner), update };
  }

  if (typeof module === "object" && module.exports) module.exports = { create };
  else root.AffSupGroups = { create };
})(typeof globalThis === "object" ? globalThis : this);
