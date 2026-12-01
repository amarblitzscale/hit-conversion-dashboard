// Daily refresh: pull seller-level early graduates from Metabase + HIT 1 Handover from Google Sheets,
// compute aggregates, write docs/data.json. Only aggregates are written - no seller IDs leave this script.
import fs from 'node:fs'; import crypto from 'node:crypto';
import { compute } from './compute.mjs';

const need = (k) => { const v = process.env[k]; if (!v) throw new Error(`Missing env var ${k}`); return v; };
// Public Metabase question (seller-level early grads, see sql/early_grads_sellers.sql) - no API key needed
const METABASE_CSV_URL = process.env.METABASE_CSV_URL || 'https://metabase.kaip.in/api/public/card/728c91c1-8d8e-4139-96a5-e4da418ada1b/query/csv';
const SA = JSON.parse(need('GOOGLE_SERVICE_ACCOUNT_JSON'));
const SHEET_ID = process.env.SHEET_ID || '1ivy104uSHyDQ4p_caQEHr9DfUh7aZgtbDaudLP0hzYE';
const GRADS_FILE = process.env.EARLY_GRADS_CSV_FILE; // local override for testing
const SHEET_RANGE = process.env.SHEET_RANGE || "Sheet1!A:J";
const YEAR = Number(process.env.YEAR || new Date().getUTCFullYear());

function parseCsv(text) { // minimal RFC4180 parser
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

async function earlyGrads() {
  let text;
  if (GRADS_FILE) text = fs.readFileSync(GRADS_FILE, 'utf8');
  else {
    const r = await fetch(METABASE_CSV_URL);
    if (!r.ok) throw new Error(`Metabase ${r.status}: ${(await r.text()).slice(0, 300)}`);
    text = await r.text();
  }
  const rows = parseCsv(text);
  const head = rows.shift().map((h) => h.trim().toLowerCase());
  const si = head.indexOf('seller_id'), wi = head.indexOf('year_week');
  if (si < 0 || wi < 0) throw new Error(`Unexpected Metabase columns: ${head}`);
  return rows.filter((x) => x[si]).map((x) => ({ seller_id: x[si], year_week: x[wi] }));
}

async function googleToken() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: SA.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(SA.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }) });
  if (!r.ok) throw new Error(`Google token ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return (await r.json()).access_token;
}

async function handoverRows() {
  const token = await googleToken();
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/${encodeURIComponent(SHEET_RANGE)}?majorDimension=ROWS`;
  const r = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Sheets ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return (await r.json()).values.slice(1); // drop header
}

const [gradSellers, sheetRows] = await Promise.all([earlyGrads(), handoverRows()]);
if (gradSellers.length < 100) throw new Error(`Only ${gradSellers.length} early-grad sellers returned - refusing to overwrite data`);
const present = [...new Set(gradSellers.map((s) => String(s.year_week).slice(0, 4)))].map(Number).sort();
const out = compute({ gradSellers, sheetRows, year: YEAR, years: present.filter((y) => y >= YEAR - 1) });
if (!out.years[YEAR]?.weeks.length) throw new Error('No weeks computed for the current year - refusing to overwrite data');

// If the Metabase question does not return an earlier year (e.g. still filtered to the current year), keep the
// last published numbers for that year instead of dropping it from the dashboard.
const outPath = new URL('../docs/data.json', import.meta.url);
try {
  const prev = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  for (const [y, v] of Object.entries(prev.years ?? {})) if (!out.years[y]) { out.years[y] = { ...v, carriedOver: true }; console.warn(`WARN: no ${y} cohorts in the Metabase result - carried over previous ${y} numbers`); }
} catch {}
out.generatedAt = new Date().toISOString();
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(`OK: ${gradSellers.length} early grads, years ${Object.keys(out.years)}, hit data through ${out.maxHit.year} wk ${out.maxHit.week}, blocks ${JSON.stringify(out.sheetBlocks)}`);
