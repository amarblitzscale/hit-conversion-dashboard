import fs from 'node:fs'; import { compute } from './compute.mjs';
const csv = fs.readFileSync('data/early_grads_sellers.csv','utf8').trim().split(/\r?\n/).slice(1).map(l=>{const [seller_id,year_week]=l.split(',');return {seller_id,year_week:year_week.replace(/"/g,'')}});
const sheetRows = JSON.parse(fs.readFileSync('data/hit1_sheet.json','utf8')).values;
const d = compute({ gradSellers: csv.map(s=>({...s,seller_id:s.seller_id.replace(/"/g,'')})), sheetRows });
console.log('block start idx', d.sheetBlockStartIndex, 'hit sellers', d.hitSellers, 'maxHitWeek', d.maxHitWeek);
console.table(d.weeks.map(w=>({wk:w.week,m:w.month,grads:w.grads,added:w.added,handed:w.handed,w5:w.w5,w3:w.w3})));
console.table(d.months);
fs.writeFileSync('data/out.json', JSON.stringify(d));
