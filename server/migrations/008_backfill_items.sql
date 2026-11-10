-- 008_backfill_items.sql · [Project-v4] 空条目恢复实项（docs/PROJECT-REDESIGN §四期）。
-- v3 反转：project.create 恢复预插每组 idx 0/1/2 三条空行；本迁移为每个现存
-- project_groups 组补齐 idx 0/1/2 的空条目行（INSERT OR IGNORE 按 PK 去重：
-- 已写入文本/有勾选的行原样保留，v3 时代建的 0 条目组补成 3 实项，
-- 老项目 15 行组不受影响）。
-- 007（DELETE trim(text)='' 且 done=0，不限 idx）保留在链里：007 清空行 → 008 补齐
-- idx 0/1/2，净效果 = 每个 project_groups 组都含 idx 0/1/2 三条基础行（三条俱在
-- 的组零写入）；历史 idx≥3 的非空行（有文本/有勾选）007 不删、008 不碰，组内
-- 总行数可以 >3，不是「每组恰好 3 行」；历史 idx≥3 的空行被 007 删掉后 008 不恢复。
-- 幂等：重放时 (project_id,grp,idx) 全部撞 PK，零写入。updated_at 取迁移执行时刻
-- 的常量毫秒（与 006 回填同款写法）。

INSERT OR IGNORE INTO project_items (project_id, grp, idx, text, done, updated_at)
  SELECT g.project_id, g.grp, i.idx, '', 0, CAST(strftime('%s','now') AS INTEGER) * 1000
  FROM project_groups g
  CROSS JOIN (SELECT 0 AS idx UNION ALL SELECT 1 UNION ALL SELECT 2) i;
