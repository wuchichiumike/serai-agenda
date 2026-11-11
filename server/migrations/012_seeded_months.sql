-- 012_seeded_months.sql · [MonthUx-fixR3] 物化标记独立表 + 历史缺口月补齐。
-- R3：seedMonthOnRead 以 months 业务行存在为「已物化」标记，先 month.patch
-- （upsertMerged 建 months 行）后 GET → 被行存在短路 → 永不补种（0 TO DO/0 习惯）；
-- 迁移 009 的 NOT EXISTS 又跳过已有 1–2 条 todos 的月份。
-- 本迁移：
-- ① 建 seeded_months(month PRIMARY KEY)：标记独立于业务行，undo 快照（TABLES 驱动）
--    不触及，撤销 month.patch 不丢标记；
-- ② 所有既有月份 todos 补到 ≥3（0–2 条者只补缺口，position 接续现有最大值；
--    3+ 条不动——本功能未上线，0-todo 月可安全补 3，无主动删空历史）；
-- ③ 无任何 habits 行的月份补 idx0 默认卡（仅 idx1 等旧行不动）；
-- ④ 为全部既有月份写标记（seeded_at = 迁移时刻）。
-- 幂等：②③ 的 WHERE 在补齐后全假；④ INSERT OR IGNORE 撞 PK 零写入；
-- ALTER 无 IF NOT EXISTS，但迁移链按 schema_version 每文件只执行一次。

CREATE TABLE seeded_months (
  month     TEXT PRIMARY KEY,
  seeded_at INTEGER NOT NULL
);

INSERT INTO todos (id, month, text, done, position, updated_at)
SELECT
  lower(hex(randomblob(4))) || '-' ||
  lower(hex(randomblob(2))) || '-' ||
  '4' || substr(lower(hex(randomblob(2))), 2) || '-' ||
  substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' ||
  lower(hex(randomblob(6))),
  m.month,
  '',
  0,
  (SELECT COALESCE(MAX(t2.position), 0) FROM todos t2 WHERE t2.month = m.month) + k.i,
  CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM months m
CROSS JOIN (SELECT 1 AS i UNION ALL SELECT 2 UNION ALL SELECT 3) k
WHERE (SELECT COUNT(*) FROM todos t WHERE t.month = m.month) + k.i <= 3;

INSERT OR IGNORE INTO habits (month, idx, name, checked, updated_at)
SELECT m.month, 0, '', '[]', CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM months m
WHERE NOT EXISTS (SELECT 1 FROM habits h WHERE h.month = m.month);

INSERT OR IGNORE INTO seeded_months (month, seeded_at)
SELECT month, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM months;
