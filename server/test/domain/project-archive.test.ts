/**
 * [Project-redesign p2] 归档语义：project.unarchive Op（NotFound / noop / 可逆）
 * + listProjects 两态 + GET /api/projects?archived=1 + 恢复摘要文案。
 */

import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { listProjects, getProject } from '../../src/query/project.js';
import { makeCtx, meta, USER_ID } from '../util.js';
import { makeApp } from '../http/util.js';

const CSRF = { origin: 'http://127.0.0.1:8080', 'x-agenda-csrf': '1' };

function create(t: ReturnType<typeof makeCtx>, title: string): string {
  const r = applyOps(t.ctx, [{ op: 'project.create', title }], meta());
  return Object.values(r.created)[0]!;
}

describe('project.unarchive Op', () => {
  it('归档 → 恢复 → 活跃列表可见，归档列表消失', () => {
    const t = makeCtx();
    const id = create(t, '论文投稿');
    applyOps(t.ctx, [{ op: 'project.delete', id }], meta());
    expect(listProjects(t.db).map((p) => p.id)).not.toContain(id);
    expect(listProjects(t.db, { archived: true }).map((p) => p.id)).toContain(id);

    const r = applyOps(t.ctx, [{ op: 'project.unarchive', id }], meta());
    expect(r.changeId).not.toBeNull();
    expect(r.summary).toBe('恢复项目《论文投稿》');
    expect(listProjects(t.db).map((p) => p.id)).toContain(id);
    expect(listProjects(t.db, { archived: true })).toHaveLength(0);
  });

  it('行不存在 → NotFound；未删除 → noop（无 change）', () => {
    const t = makeCtx();
    expect(() =>
      applyOps(t.ctx, [{ op: 'project.unarchive', id: randomUUID() }], meta()),
    ).toThrowError(/不存在/);
    const id = create(t, 'P');
    const r = applyOps(t.ctx, [{ op: 'project.unarchive', id }], meta());
    expect(r.noop).toBe(true);
    expect(r.changeId).toBeFalsy();
  });

  it('恢复可逆：撤销 unarchive 回到归档态，再撤销 delete 回到活跃态', () => {
    const t = makeCtx();
    const id = create(t, 'P');
    const del = applyOps(t.ctx, [{ op: 'project.delete', id }], meta());
    const un = applyOps(t.ctx, [{ op: 'project.unarchive', id }], meta());
    undoChange(t.ctx, un.changeId!, { userId: USER_ID, role: 'owner' });
    expect(getProject(t.db, id).archived).toBe(true);
    undoChange(t.ctx, del.changeId!, { userId: USER_ID, role: 'owner' });
    expect(getProject(t.db, id).archived).toBeUndefined();
  });

  it('归档项目详情可读（archived 标记）；写入仍 NotFound', () => {
    const t = makeCtx();
    const id = create(t, '论文投稿');
    applyOps(t.ctx, [{ op: 'project.delete', id }], meta());
    const p = getProject(t.db, id);
    expect(p.archived).toBe(true);
    expect(p.title).toBe('论文投稿');
    expect(() =>
      applyOps(t.ctx, [{ op: 'project.patch', id, priority: 'A' }], meta()),
    ).toThrowError();
  });
});

describe('GET /api/projects?archived=1', () => {
  it('两态列表：活跃不含软删行，archived=1 只含软删行', async () => {
    const app = await makeApp();
    const { cookie } = await app.loginCookie();
    const post = async (ops: unknown[]) => {
      const r = await app.inject({
        method: 'POST',
        url: '/api/ops',
        headers: { cookie, ...CSRF },
        payload: { ops },
      });
      expect(r.statusCode).toBe(200);
      return r.json() as { created: Record<string, string> };
    };
    const a = (await post([{ op: 'project.create', title: '活跃' }])).created['0']!;
    const b = (await post([{ op: 'project.create', title: '归档' }])).created['0']!;
    await post([{ op: 'project.delete', id: b }]);

    const r1 = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie } });
    expect(r1.statusCode).toBe(200);
    expect((r1.json() as { id: string }[]).map((x) => x.id)).toEqual([a]);

    const r2 = await app.inject({
      method: 'GET',
      url: '/api/projects?archived=1',
      headers: { cookie },
    });
    expect(r2.statusCode).toBe(200);
    expect((r2.json() as { id: string }[]).map((x) => x.id)).toEqual([b]);

    // unarchive 走 POST /api/ops 全链路
    const r3 = await post([{ op: 'project.unarchive', id: b }]);
    expect(r3).toBeTruthy();
    const r4 = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie } });
    expect((r4.json() as { id: string }[]).map((x) => x.id)).toEqual([a, b]);
  });
});

describe('agent list_projects 输出尾行', () => {
  it('含「已归档 N 个」', async () => {
    const t = makeCtx();
    create(t, 'A');
    const b = create(t, 'B');
    applyOps(t.ctx, [{ op: 'project.delete', id: b }], meta());
    const { runTool } = await import('../../src/agent/tools.js');
    const res = await runTool(t.ctx, 'list_projects', '{}', {
      conversationId: randomUUID(),
      messageId: randomUUID(),
      proposalCount: 0,
    });
    expect(res.content).toMatch(/已归档 1 个$/);
  });
});
