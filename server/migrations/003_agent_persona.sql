-- 003_agent_persona.sql · agent 可命名人格（docs/07 §2 update_persona）。
-- 单行 'default'：name 空串 = 未命名（显示/自称回落默认「日程助理」）；notes = 用户偏好备忘。
-- persona 是 agent 自身设置，不是日程业务数据，不走提案（D9 只约束业务数据）。
CREATE TABLE agent_persona (
  id         TEXT PRIMARY KEY CHECK (id = 'default'),
  name       TEXT NOT NULL DEFAULT '',
  notes      TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
