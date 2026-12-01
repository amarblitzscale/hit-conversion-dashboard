// Pure computation: (early-grad sellers, HIT 1 Handover rows) -> dashboard data. No I/O, no seller IDs in the output.
const KEY = 16;
export const WINDOWS = [3, 5, 7, 10, 12];           // "hit within N weeks of go-live"
export const MAX_AGE = 119;                          // weeks-from-go-live histogram length (last bin = 119+)
export const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const key = (id) => String(id ?? '').trim().slice(0, KEY);
const wkOf = (r) => { const n = parseInt(String(r?.[0] ?? '').trim(), 10); return Number.isFinite(n) ? n : null; };

// ISO calendar helpers
export function isoWeeksInYear(y) {
  const d = new Date(Date.UTC(y, 11, 28)); // Dec 28 is always in the last ISO week
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / 86400000 + 1) / 7);
}
export function isoWeekMonth(year, week) { // ISO week belongs to the month containing its Thursday
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const mon1 = new Date(jan4); mon1.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
  const thu = new Date(mon1); thu.setUTCDate(mon1.getUTCDate() + (week - 1) * 7 + 3);
  return thu.getUTCMonth() + 1;
}

// The HIT 1 Handover tab stacks one block per year (week numbers 1..52 each) and the older blocks contain
// some late-added rows out of order. Split wherever the week number drops by 20+ (a year reset), then:
//   last year  = the final segment
//   year-1     = every segment before it, back to (not including) the previous full-year segment
//                (starts at week 1-2, >=300 rows covering >=45 distinct weeks), which is year-2 and is ignored.
export function sheetBlocks(rows, lastYear) {
  const segs = []; let cur = null, prev = null;
  rows.forEach((r, i) => {
    const w = wkOf(r); if (w === null) return;
    if (prev !== null && prev - w >= 20) { segs.push(cur); cur = null; }
    (cur ??= { start: i, end: i, first: w, weeks: new Set(), rows: [] });
    cur.end = i; cur.weeks.add(w); cur.rows.push(r); prev = w;
  });
  if (cur) segs.push(cur);
  const blocks = new Map();
  const last = segs.pop(); blocks.set(lastYear, { start: last.start, end: last.end, rows: last.rows });
  const prevRows = []; let pStart = null, pEnd = null;
  while (segs.length) {
    const s = segs[segs.length - 1];
    if (s.first <= 2 && s.rows.length >= 300 && s.weeks.size >= 45) break;
    segs.pop(); prevRows.unshift(...s.rows); pStart = s.start; pEnd ??= s.end;
  }
  if (prevRows.length) blocks.set(lastYear - 1, { start: pStart, end: pEnd, rows: prevRows });
  return blocks;
}

export function compute({ gradSellers, sheetRows, year = new Date().getUTCFullYear(), years }) {
  const blocks = sheetBlocks(sheetRows, year);
  const cohortYears = years ?? [...blocks.keys()].sort();
  // absolute week index so "within N weeks" can cross a year boundary: 2025 wk n -> n, 2026 wk n -> 52 + n ...
  const base = (y) => { let b = 0; for (let k = Math.min(...cohortYears); k < y; k++) b += isoWeeksInYear(k); return b; };
  let maxAbs = 0, maxLabel = null;

  // hits per cohort year Y use blocks of year >= Y only (a hit logged before go-live year is not that cohort's hit)
  const hitMaps = new Map();
  for (const Y of cohortYears) {
    const m = new Map();
    for (const [by, b] of blocks) {
      if (by < Y) continue;
      for (const r of b.rows) {
        const w = wkOf(r), k = key(r[2]);
        if (w === null || k.length < KEY) continue;
        const abs = base(by) + w, h = String(r[9] ?? '').trim().toUpperCase() === 'TRUE';
        if (abs > maxAbs) { maxAbs = abs; maxLabel = { year: by, week: w }; }
        const c = m.get(k);
        if (!c) m.set(k, { first: abs, handed: h }); else { c.first = Math.min(c.first, abs); c.handed ||= h; }
      }
    }
    hitMaps.set(Y, m);
  }

  const out = { ns: WINDOWS, maxHit: maxLabel, years: {}, sheetBlocks: {} };
  for (const [y, b] of blocks) out.sheetBlocks[y] = { firstRow: b.start + 2, lastRow: b.end + 2, rows: b.rows.length };
  for (const Y of cohortYears) {
    const hits = hitMaps.get(Y), byWeek = new Map(), seen = new Set();
    for (const s of gradSellers) {
      const id = key(s.seller_id), yw = String(s.year_week);
      if (!yw.startsWith(String(Y)) || seen.has(id)) continue; // each seller once
      seen.add(id);
      const w = parseInt(yw.slice(4), 10), abs = base(Y) + w;
      const a = byWeek.get(w) ?? { week: w, grads: 0, added: 0, handed: 0, w: Object.fromEntries(WINDOWS.map((n) => [n, 0])),
        ages: new Array(MAX_AGE + 1).fill(0), agesHanded: new Array(MAX_AGE + 1).fill(0) };
      a.grads++;
      const h = hits.get(id);
      if (h) { const ag = Math.min(Math.max(h.first - abs, 0), MAX_AGE); a.ages[ag]++; if (h.handed) a.agesHanded[ag]++; // histogram of weeks from go-live to first hit (for like-for-like views)
        a.added++; if (h.handed) a.handed++; for (const n of WINDOWS) if (h.first <= abs + n) a.w[n]++; }
      byWeek.set(w, a);
    }
    const weeks = [...byWeek.values()].sort((a, b) => a.week - b.week).map((a) => ({
      ...a, month: isoWeekMonth(Y, a.week),
      mature: Object.fromEntries(WINDOWS.map((n) => [n, base(Y) + a.week + n <= maxAbs])),
    }));
    const months = [];
    for (let m = 1; m <= 12; m++) {
      const ws = weeks.filter((x) => x.month === m); if (!ws.length) continue;
      const sum = (f, p = () => true) => ws.filter(p).reduce((t, x) => t + f(x), 0);
      const mo = { month: m, label: MONTHS[m - 1], weeks: ws.map((x) => x.week), grads: sum((x) => x.grads),
        added: sum((x) => x.added), handed: sum((x) => x.handed), w: {}, wm: {}, gm: {}, complete: {} };
      for (const n of WINDOWS) {
        mo.w[n] = sum((x) => x.w[n]);
        mo.wm[n] = sum((x) => x.w[n], (x) => x.mature[n]);      // numerator over mature weeks only
        mo.gm[n] = sum((x) => x.grads, (x) => x.mature[n]);     // denominator over mature weeks only
        mo.complete[n] = ws.every((x) => x.mature[n]);
      }
      months.push(mo);
    }
    out.years[Y] = { weeks, months, hitSellers: hits.size };
  }
  return out;
}
