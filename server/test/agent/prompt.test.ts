/**
 * prompt.ts persona 单测（docs/07 §3）：有/无 name 的身份段文案、notes 注入。
 */

import { describe, expect, it } from 'vitest';
import { buildSystemPrompt } from '../../src/agent/prompt.js';

const BASE = {
  today: '2026-11-09',
  tz: 'Asia/Shanghai',
  view: { name: 'day', date: '2026-11-09' },
};

describe('buildSystemPrompt 身份段（persona）', () => {
  it('无 name：默认自称 + 起名指引', () => {
    const p = buildSystemPrompt({ ...BASE, persona: { name: '', notes: '' } });
    expect(p).toContain(
      '你是 SerAI Agenda 的日程助理（Agenda Assistant），目前还没有名字；用户想给你起名时可以接受并用 update_persona 记住',
    );
    expect(p).not.toContain('用户对你的偏好备忘');
    expect(p.length).toBeLessThan(1200);
  });

  it('有 name：「{name}」身份句', () => {
    const p = buildSystemPrompt({ ...BASE, persona: { name: '小爱', notes: '' } });
    expect(p).toContain('你是「小爱」，SerAI Agenda 的日程助理（Agenda Assistant）');
    expect(p).not.toContain('目前还没有名字');
  });

  it('notes 非空：注入偏好备忘段', () => {
    const p = buildSystemPrompt({
      ...BASE,
      persona: { name: '小爱', notes: '说话温柔点；称呼用户为老板' },
    });
    expect(p).toContain('用户对你的偏好备忘（请遵守）：说话温柔点；称呼用户为老板');
    // 备忘在数据规则之前、身份段之后
    expect(p.indexOf('你是「小爱」')).toBeLessThan(p.indexOf('用户对你的偏好备忘'));
    expect(p.indexOf('用户对你的偏好备忘')).toBeLessThan(p.indexOf('数据规则'));
  });
});
