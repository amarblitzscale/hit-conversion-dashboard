-- Seller-level version of Metabase question 16648 (Early Graduation HITS v1).
-- Same definitions; the final SELECT returns one row per go-live seller instead of aggregating.
WITH params AS (
  SELECT 202634 AS cutover_week, 3 AS early_window, 0 AS grace_days
),
week_index AS (
  SELECT year_week,
    ROW_NUMBER() OVER (ORDER BY CAST(year_week AS INT64)) AS week_num,
    DATE_TRUNC(DATE(MIN(start_date)), ISOWEEK) AS week_start
  FROM `blitzscale-prod-project.nushop.gc_view_3`
  GROUP BY year_week
),
seller_cohort AS (
  SELECT seller_id, MIN(year_week) AS cohort_week
  FROM `blitzscale-prod-project.nushop.gc_view_3`
  WHERE marketing_spend >= 1000 AND team_mapping = 'HIT'
  GROUP BY seller_id
),
cohort AS (
  SELECT sc.seller_id, sc.cohort_week, wi.week_num AS cohort_week_num,
    CAST(sc.cohort_week AS INT64) >= p.cutover_week AS is_new_def,
    DATE_ADD(wi.week_start, INTERVAL (p.early_window * 7 + 6) DAY) AS early_deadline,
    SAFE_CAST(ts.graduated_at AS DATE) AS ts_graduated_at
  FROM seller_cohort sc
  JOIN week_index wi ON wi.year_week = sc.cohort_week
  CROSS JOIN params p
  LEFT JOIN `blitzscale-prod-project.nushop.auto_ts_sellers` ts ON ts.seller_id = sc.seller_id
),
pnl_graduation AS (
  SELECT c.seller_id, MIN(wi.week_num - c.cohort_week_num) AS grad_offset
  FROM cohort c
  JOIN `blitzscale-prod-project.nushop.gc_view_3` t ON t.seller_id = c.seller_id
  JOIN week_index wi ON wi.year_week = t.year_week
  WHERE wi.week_num >= c.cohort_week_num AND t.profit_loss_perc2 > -30 AND t.marketing_spend >= 0
  GROUP BY c.seller_id
),
classified AS (
  SELECT c.*,
    COALESCE(g.grad_offset <= p.early_window, FALSE) AS pnl_early,
    c.is_new_def AND COALESCE(c.ts_graduated_at <= DATE_ADD(c.early_deadline, INTERVAL p.grace_days DAY), FALSE) AS ts_early
  FROM cohort c CROSS JOIN params p
  LEFT JOIN pnl_graduation g ON g.seller_id = c.seller_id
)
SELECT seller_id, cohort_week AS year_week
FROM classified
WHERE cohort_week >= '202501' AND (ts_early OR pnl_early)
