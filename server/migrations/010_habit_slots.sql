-- 010_habit_slots.sql · [MonthUx 需求⑤] 习惯卡片从「固定两张」放开为最多 4 张：
-- 重建 habits 表，把 CHECK (idx IN (0,1)) 换成 CHECK (idx BETWEEN 0 AND 3)。
-- habits 无外键引用（001 全表扫描确认），标准建新-拷贝-删旧-改名四步，
-- 数据无损（含 updated_at 原样拷贝）。重放安全：迁移链按 schema_version 只跑一次。

CREATE TABLE habits_new (
  month       TEXT NOT NULL,
  idx         INTEGER NOT NULL CHECK (idx BETWEEN 0 AND 3),  -- [MonthUx] 最多 4 张卡
  name        TEXT NOT NULL DEFAULT '',
  checked     TEXT NOT NULL DEFAULT '[]',   -- JSON 升序整数数组，元素 1..31
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (month, idx)
);
INSERT INTO habits_new (month, idx, name, checked, updated_at)
  SELECT month, idx, name, checked, updated_at FROM habits;
DROP TABLE habits;
ALTER TABLE habits_new RENAME TO habits;
