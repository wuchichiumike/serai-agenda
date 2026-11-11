-- 011_seed_habit_default.sql · [MonthUx-fixR1] 默认习惯卡实条化。
-- R1：读取层虚拟合成 idx0 默认卡与 planHabitAdd（按真实行算 max）互踩——
-- 无 habits 行的月份 GET 显示 1 张虚拟卡，POST habit.add 的新卡落 idx0
-- 顶掉虚拟显示，视图仍 1 张。修复：seedMonthOnRead 物化时同步种 idx0 真实
-- 默认行；本迁移为「已物化（months 行存在）且无任何 habits 行」的历史月份
-- 补同款 1 条（name 空、checked=[]）。
-- 有真实行的月份（含仅 idx1 的旧数据）零触碰——「预设 1 张」只对新/空月份，
-- 与读取层旧虚拟合成语义一致（虚拟合成同样只在零行时发生）。
-- 全删（habit.delete 清空）的月份 months 行已存在 → 011 只在迁移时点跑一次，
-- 之后 seedMonthOnRead 因已物化不再补种：删除被尊重，0 张合法。
-- 幂等：INSERT OR IGNORE 撞 PK (month,0) 零写入；重放全零写入。

INSERT OR IGNORE INTO habits (month, idx, name, checked, updated_at)
SELECT m.month, 0, '', '[]', CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM months m
WHERE NOT EXISTS (SELECT 1 FROM habits h WHERE h.month = m.month);
