/* Only reuse rows whose account, date and server revision still match. */
(function (root) {
  "use strict";
  const metadata = "id,record_date,aff_revision";
  const stamp = row => row ? (row.aff_revision || row.id) : "empty";

  async function read({ client, owner, dates, store, previous, assertOwner }) {
    if (!owner || !dates.length) return [];
    const known = new Map();
    const inView = previous?.ownerId === owner ? previous.records : null;
    await Promise.all(dates.map(async date => {
      const item = inView?.get(date);
      if (item?.revision) {
        known.set(date, item);
        return;
      }
      try {
        const cached = await store.get(owner, date);
        if (cached?.revision) known.set(date, { record_date: date, revision: cached.revision, data: cached.rows });
      } catch (_) { /* Disk cache unavailable. Fall back to a cloud read. */ }
    }));

    async function query(withData, subset) {
      const rows = new Map();
      for (let offset = 0; ; offset += 500) {
        assertOwner(owner);
        let request = client.from("campaign_data").select(withData ? metadata + ",data" : metadata)
          .eq("user_id", owner);
        request = subset ? request.in("record_date", subset)
          : request.gte("record_date", dates[0]).lte("record_date", dates[dates.length - 1]);
        request = request.order("record_date", { ascending: true }).order("created_at", { ascending: false });
        const { data, error } = await request.range(offset, offset + 499);
        if (error) throw error;
        assertOwner(owner);
        if (!Array.isArray(data)) throw Error("ไม่ได้รับข้อมูลยอดจากคลาวด์");
        for (const record of data) {
          if (!rows.has(record.record_date)) rows.set(record.record_date, record);
        }
        if (data.length < 500) break;
      }
      return rows;
    }

    // Cold start needs only one query. A warm start checks lightweight stamps first.
    const warm = known.size > 0;
    const latest = await query(!warm);
    if (warm) {
      const changed = dates.filter(date => latest.has(date) &&
        (!known.has(date) || known.get(date).revision !== stamp(latest.get(date))));
      for (let i = 0; i < changed.length; i += 60) {
        const batch = changed.slice(i, i + 60);
        const fresh = await query(true, batch);
        // The body can be newer than the stamp, or deleted during the fetch.
        for (const date of batch) latest.set(date, fresh.get(date));
      }
    }
    return dates.map(date => {
      const row = latest.get(date);
      const revision = stamp(row);
      if (revision && known.get(date)?.revision === revision) return { ...known.get(date), changed: false };
      if (row && !Array.isArray(row.data)) throw Error("รูปแบบข้อมูลยอดไม่ถูกต้อง " + date);
      return { record_date: date, data: row?.data || [], revision, changed: true };
    });
  }
  if (typeof module === "object" && module.exports) module.exports = { read };
  else root.AffCampaignRead = { read };
})(typeof globalThis === "object" ? globalThis : this);
