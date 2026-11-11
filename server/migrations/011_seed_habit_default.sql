-- 011_seed_habit_default.sql · [MonthUx-fixR1] 为「已物化（months 行存在）且无任何 habits 行」
-- 的历史月份补 1 条 idx0 默认习惯行（name 空、checked=[]），与 seedMonthOnRead 新月份播种同款；
-- 幂等（INSERT OR IGNORE 撞 PK 零写入）。

INSERT OR IGNORE INTO habits (month, idx, name, checked, updated_at)
SELECT m.month, 0, '', '[]', CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM months m
WHERE NOT EXISTS (SELECT 1 FROM habits h WHERE h.month = m.month);
