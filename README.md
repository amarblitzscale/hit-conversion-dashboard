# Early graduate → HIT dashboard

Static page in `docs/` (GitHub Pages), data in `docs/data.json` (aggregates only, no seller IDs).
`.github/workflows/refresh.yml` rebuilds it daily via `scripts/refresh.mjs`.

## Setup
1. Push to a GitHub repo; Settings → Pages → Deploy from branch → `main` / `/docs`.
2. Repo secret: `GOOGLE_SERVICE_ACCOUNT_JSON`
   (service account key; share the Google Sheet with its email as Viewer).
3. Actions → "Refresh dashboard data" → Run workflow.

## Notes
- Metabase source is the public question https://metabase.kaip.in/public/question/728c91c1-8d8e-4139-96a5-e4da418ada1b (no API key). `sql/early_grads_sellers.sql` is its SQL: question 16648 with a seller-level final SELECT (same definitions, cohorts from 202601).
- `scripts/compute.mjs` holds the metric logic: seller match on first 16 chars of ID, each seller once, 2026 = last block of the sheet,
  "within N" = first hit week <= go-live week + N, months = ISO week's Thursday month.
- Local check: `node scripts/local-run.mjs` using files in `data/` (git-ignored).
