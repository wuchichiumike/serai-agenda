-- 009_seed_todos.sql · [MonthUx 需求①] TO DO 虚改实：为 todos 表无行的既有月份
-- 各补 3 条空 text 真实行（position 1/2/3，id 用 SQLite 合成的 UUID v4 文本，
-- 与 shared 的 z.uuid() 校验格式兼容，todo.patch/delete 可直接操作）。
-- 「既有月份」= months 表已有行的月份（读取层 seedMonthOnRead 以 months 行存在
-- 为「已物化」判据，本迁移补的月份此后 GET 不再补种）。
-- 只有 todos 行没有 months 行的历史月份不在这里处理：其行存在，读取时
-- seedMonthOnRead 因 count>=3 不补种（<3 的月份属极早期数据，补到 3 无害）。
-- 幂等：重放时所有月份都已有 todos 行，NOT EXISTS 全假，零写入。

INSERT INTO todos (id, month, text, done, position, updated_at)
SELECT
  lower(hex(randomblob(4))) || '-' ||
  lower(hex(randomblob(2))) || '-' ||
  '4' || substr(lower(hex(randomblob(2))), 2) || '-' ||
  substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' ||
  lower(hex(randomblob(6))),
  m.month, '', 0, k.i, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM months m
CROSS JOIN (SELECT 1 AS i UNION ALL SELECT 2 UNION ALL SELECT 3) k
WHERE NOT EXISTS (SELECT 1 FROM todos t WHERE t.month = m.month);
