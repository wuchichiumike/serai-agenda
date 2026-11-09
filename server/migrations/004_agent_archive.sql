-- 004_agent_archive.sql · chat「开启新对话」归档列（docs/04 §网站agent）。
-- archived_at 空 = 活跃会话；非空 = 已归档：列表排除、详情 7 天内可读、
-- 超过 7 天由 maintenance/purge.ts 物理删除（滚动归档存储）。
-- SQLite 对可空列 ALTER ADD COLUMN 是元数据级操作，直接加。
ALTER TABLE agent_conversations ADD COLUMN archived_at INTEGER;
