// Pure computation: (early-grad sellers, HIT 1 Handover rows) -> dashboard data. No I/O, no seller IDs in the output.
const KEY = 16;
const key = (id) => String(id ?? '').trim().slice(0, KEY);

// Sheet rows are [Week(A) ... SellerID(C) ... HandoverStatus(J)] from A:J. The sheet holds several yearly
// blocks stacked on top of each other; the 2026 block is the last one, i.e. everything after the final
// "week 50+ -> week 1" reset.
export function currentYearRows(rows) {
  const wk = (r) => { const n = parseInt(String(r?.[0] ?? '').trim(), 10); return Number.isFinite(n) ? n : null; };
  let start = 0, prev = null;
  rows.forEach((r, i) => {
    const w = wk(r); if (w === null) return;
    if (w === 1 && prev !== null && prev >= 50) start = i;
    prev = w;
  });
  return { start, rows: rows.slice(start) };
}

export function isoWeekMonth(year, week) {
  // ISO week belongs to the month containing its Thursday.
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const mon1 = new Date(jan4); mon1.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
  const thu = new Date(mon1); thu.setUTCDate(mon1.getUTCDate() + (week - 1) * 7 + 3);
  return thu.getUTCMonth() + 1; // 1..12
}
export const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export function compute({ gradSellers, sheetRows, year = 2026 }) {
  const { start, rows } = currentYearRows(sheetRows);
  // hit map: first 16 chars of seller id -> {first week, handed over if any row TRUE}
  const hits = new Map();
  for (const r of rows) {
    const w = parseInt(String(r[0] ?? '').trim(), 10), k = key(r[2]);
    if (!Number.isFinite(w) || k.length < KEY) continue;
    const h = String(r[9] ?? '').trim().toUpperCase() === 'TRUE';
    const cur = hits.get(k);
    if (!cur) hits.set(k, { first: w, handed: h });
    else { cur.first = Math.min(cur.first, w); cur.handed = cur.handed || h; }
  }
  const maxHitWeek = Math.max(...[...hits.values()].map((x) => x.first));

  const byWeek = new Map();
  const seen = new Set();
  for (const s of gradSellers) {
    const id = key(s.seller_id), yw = String(s.year_week);
    if (!yw.startsWith(String(year)) || seen.has(id)) continue; // count each seller once
    seen.add(id);
    const w = parseInt(yw.slice(4), 10);
    const a = byWeek.get(w) ?? { week: w, grads: 0, added: 0, handed: 0, w5: 0, w3: 0 };
    a.grads++;
    const h = hits.get(id);
    if (h) {
      a.added++; if (h.handed) a.handed++;
      if (h.first <= w + 5) a.w5++;
      if (h.first <= w + 3) a.w3++;
    }
    byWeek.set(w, a);
  }
  const weeks = [...byWeek.values()].sort((a, b) => a.week - b.week).map((a) => ({
    ...a, month: isoWeekMonth(year, a.week),
    mature5: a.week + 5 <= maxHitWeek, mature3: a.week + 3 <= maxHitWeek,
  }));

  const months = [];
  for (let m = 1; m <= 12; m++) {
    const ws = weeks.filter((x) => x.month === m); if (!ws.length) continue;
    const sum = (f, p = () => true) => ws.filter(p).reduce((t, x) => t + f(x), 0);
    months.push({
      month: m, label: MONTHS[m - 1], weeks: ws.map((x) => x.week),
      grads: sum((x) => x.grads), added: sum((x) => x.added), handed: sum((x) => x.handed),
      w5: sum((x) => x.w5), w3: sum((x) => x.w3),
      grads5: sum((x) => x.grads, (x) => x.mature5), w5m: sum((x) => x.w5, (x) => x.mature5),
      grads3: sum((x) => x.grads, (x) => x.mature3), w3m: sum((x) => x.w3, (x) => x.mature3),
      complete5: ws.every((x) => x.mature5), complete3: ws.every((x) => x.mature3),
    });
  }
  return { year, maxHitWeek, sheetBlockStartIndex: start, hitSellers: hits.size, weeks, months };
}
