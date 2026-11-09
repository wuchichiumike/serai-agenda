/**
 * agent 人格（persona，docs/07 §2 update_persona、迁移 003）。
 * 单行 'default'。语义：
 * - name 空串 = 未命名，显示/自称由消费方回落 DEFAULT_PERSONA_NAME；
 * - setPersona 局部更新：字段缺省/null = 不改，'' = 清空（name 回落默认）。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from '../ctx.js';

/** 未命名时的默认自称（前端 chat 标题、系统提示共用文案基准） */
export const DEFAULT_PERSONA_NAME = '日程助理';

export type Persona = { name: string; notes: string };

export function getPersona(db: DatabaseSync): Persona {
  const row = db
    .prepare('SELECT name, notes FROM agent_persona WHERE id = ?')
    .get('default') as { name: string; notes: string } | undefined;
  return row ? { name: row.name, notes: row.notes } : { name: '', notes: '' };
}

export type PersonaPatch = { name?: string | null; notes?: string | null };

export function setPersona(
  db: DatabaseSync,
  clock: Clock,
  patch: PersonaPatch,
): Persona {
  const cur = getPersona(db);
  const name =
    patch.name === undefined || patch.name === null ? cur.name : patch.name;
  const notes =
    patch.notes === undefined || patch.notes === null ? cur.notes : patch.notes;
  db.prepare(
    `INSERT INTO agent_persona(id, name, notes, updated_at)
     VALUES ('default', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, notes = excluded.notes, updated_at = excluded.updated_at`,
  ).run(name, notes, clock.now());
  return { name, notes };
}
