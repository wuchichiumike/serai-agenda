/**
 * persona.ts 单测（docs/07 §2、迁移 003）：默认值、局部更新、
 * null/缺省不改、'' 清空回落、upsert 幂等。
 */

import { describe, expect, it } from 'vitest';
import { makeCtx } from '../util.js';
import { DEFAULT_PERSONA_NAME, getPersona, setPersona } from '../../src/agent/persona.js';

describe('getPersona 默认值', () => {
  it('无行 → name/notes 均空串；默认自称常量存在', () => {
    const { db } = makeCtx();
    expect(getPersona(db)).toEqual({ name: '', notes: '' });
    expect(DEFAULT_PERSONA_NAME).toBe('日程助理');
  });
});

describe('setPersona 局部更新', () => {
  it('首次 set 创建 default 行；缺省字段不改', () => {
    const { db, clock } = makeCtx();
    const p = setPersona(db, clock, { name: '小爱' });
    expect(p).toEqual({ name: '小爱', notes: '' });
    expect(getPersona(db)).toEqual({ name: '小爱', notes: '' });
    // 只改 notes，name 保留
    expect(setPersona(db, clock, { notes: '说话温柔点' })).toEqual({
      name: '小爱',
      notes: '说话温柔点',
    });
  });

  it('null 不改，空串清空', () => {
    const { db, clock } = makeCtx();
    setPersona(db, clock, { name: '小爱', notes: '叫我老板' });
    expect(setPersona(db, clock, { name: null, notes: null })).toEqual({
      name: '小爱',
      notes: '叫我老板',
    });
    // '' 清空 name（显示回落默认由消费方处理）
    expect(setPersona(db, clock, { name: '' })).toEqual({ name: '', notes: '叫我老板' });
    expect(setPersona(db, clock, { notes: '' })).toEqual({ name: '', notes: '' });
  });

  it('upsert 幂等：重复 set 只有一行，updated_at 用注入时钟', () => {
    const { db, clock } = makeCtx();
    clock.set(1000);
    setPersona(db, clock, { name: '小爱' });
    clock.set(2000);
    setPersona(db, clock, { name: '小爱' });
    const rows = db.prepare('SELECT id, name, updated_at FROM agent_persona').all() as {
      id: string;
      name: string;
      updated_at: number;
    }[];
    expect(rows).toEqual([{ id: 'default', name: '小爱', updated_at: 2000 }]);
  });
});
