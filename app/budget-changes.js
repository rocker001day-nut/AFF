/* Compare verified daily snapshots. A difference is observed, not a record of a manual edit. */
(function (root) {
  "use strict";
  const time = row => Date.parse(row.date + "T00:00:00Z");
  const cents = value => Math.round(value * 100);
  const valid = day => day && !day.missing && !day.ambiguous && !day.incomplete &&
    Number.isFinite(day.budget) && day.budget > 0;

  function compare(history) {
    const rows = [...history].sort((a,b) => time(a) - time(b));
    const changes = [];
    for (let i = 1; i < rows.length; i++) {
      const before = rows[i - 1], after = rows[i];
      if (!valid(before) || !valid(after) || before.budgetScope !== after.budgetScope ||
          time(after) - time(before) !== 86400000 || cents(before.budget) === cents(after.budget)) continue;

      function profit(direction, count) {
        const baseline = direction < 0 ? before : after;
        let total = 0;
        for (let step = 1; step <= count; step++) {
          const row = rows[i + step * direction];
          if (!valid(row) || row.absent?.length || !Number.isFinite(row.profit) ||
              time(row) !== time(after) + direction * step * 86400000 ||
              row.budgetScope !== baseline.budgetScope || row.budgetSplit !== baseline.budgetSplit ||
              cents(row.budget) !== cents(baseline.budget)) return null;
          total += row.profit;
        }
        return total;
      }
      changes.push({ date: after.date, before: before.budget, after: after.budget,
        before3: profit(-1,3), after3: profit(1,3), before7: profit(-1,7), after7: profit(1,7) });
    }
    return changes;
  }
  if (typeof module === "object" && module.exports) module.exports = { compare };
  else root.AffBudgetChanges = { compare };
})(typeof globalThis === "object" ? globalThis : this);
