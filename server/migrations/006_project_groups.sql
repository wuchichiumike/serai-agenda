-- 006_project_groups.sql · [Project-v2] 组模型放开（docs/PROJECT-REDESIGN §二期增补）。
-- ① 新表 project_groups：项目分组（组数不限、组有小标题），FK 级联随项目物理删除。
-- ② project_items 重建去 CHECK：SQLite 无 DROP CONSTRAINT，走 CREATE 新表 →
--    INSERT SELECT → DROP 旧表 → RENAME。grp/idx 仅 CHECK >= 0；FK CASCADE 保留。
--    老项目 15 行数据原样保留（含 PK 坐标与 updated_at）。
-- ③ 回填：每个现存项目补组 0/1/2（title 空串 = 前端显示「第N组」）。

CREATE TABLE project_groups (
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  grp         INTEGER NOT NULL CHECK (grp >= 0),
  title       TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (project_id, grp)
);

CREATE TABLE project_items_new (
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  grp         INTEGER NOT NULL CHECK (grp >= 0),
  idx         INTEGER NOT NULL CHECK (idx >= 0),
  text        TEXT NOT NULL DEFAULT '',
  done        INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (project_id, grp, idx)
);

INSERT INTO project_items_new (project_id, grp, idx, text, done, updated_at)
  SELECT project_id, grp, idx, text, done, updated_at FROM project_items;

DROP TABLE project_items;

ALTER TABLE project_items_new RENAME TO project_items;

INSERT INTO project_groups (project_id, grp, title, updated_at)
  SELECT p.id, g.grp, '', CAST(strftime('%s','now') AS INTEGER) * 1000
  FROM projects p
  CROSS JOIN (SELECT 0 AS grp UNION ALL SELECT 1 UNION ALL SELECT 2) g;
