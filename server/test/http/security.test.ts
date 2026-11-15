/**
 * Phase 2 验收测试 4/5/7/8：CSRF、Host 421、source 判定、agent 撤销权限。
 */

import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { AGENT, CSRF, HOST, OWNER, SLOT_OP, makeApp, userId } from './util.js';

describe('Host 校验（docs/01 §5）', () => {
  it('Host 不在允许列表 → 421 MisdirectedRequest', async () => {
    const a = await makeApp();
    const r = await a.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: 'evil.example.com' },
    });
    expect(r.statusCode).toBe(421);
    expect((r.json() as { error: { code: string } }).error.code).toBe(
      'MisdirectedRequest',
    );
    // 公网 origin 的 host 允许
    const ok = await a.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: 'agenda.serainetwork.com' },
    });
    expect(ok.statusCode).toBe(200);
    await a.app.close();
  });
});

describe('CSRF（cookie 会话的非 GET 请求）', () => {
  it('不带 X-Agenda-CSRF → 403；Origin 非法 → 403；带齐 → 200', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const noCsrf = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, origin: 'http://127.0.0.1:8080' },
      payload: { ops: [SLOT_OP] },
    });
    expect(noCsrf.statusCode).toBe(403);

    const badOrigin = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, origin: 'https://evil.example.com', 'x-agenda-csrf': '1' },
      payload: { ops: [SLOT_OP] },
    });
    expect(badOrigin.statusCode).toBe(403);

    const good = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [SLOT_OP] },
    });
    expect(good.statusCode).toBe(200);
    await a.app.close();
  });

  it('bearer 请求不受 CSRF 影响', async () => {
    const a = await makeApp();
    const { token } = await a.loginToken(OWNER.username, OWNER.password, 'dsh');
    const r = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${token}`, host: HOST },
      payload: { ops: [SLOT_OP] },
    });
    expect(r.statusCode).toBe(200);
    await a.app.close();
  });

  it('GET 请求不需要 CSRF 头', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const r = await a.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    await a.app.close();
  });
});

describe('source 由服务端按凭据决定（docs/04 §3、docs/10 §2.7）', () => {
  it('cookie → web；bearer client=dsh → dsh；bearer 其它 client → api', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const w = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [{ ...SLOT_OP, hour: 9 }] },
    });
    expect(w.statusCode).toBe(200);

    const dshTok = (await a.loginToken(OWNER.username, OWNER.password, 'dsh')).token;
    const d = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${dshTok}` },
      payload: { ops: [{ ...SLOT_OP, hour: 10 }] },
    });
    expect(d.statusCode).toBe(200);

    const apiTok = (await a.loginToken(OWNER.username, OWNER.password, 'script')).token;
    const p = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${apiTok}` },
      payload: { ops: [{ ...SLOT_OP, hour: 11 }] },
    });
    expect(p.statusCode).toBe(200);

    // 客户端试图指定 source 也被忽略（schema 里没有这个字段）
    const fake = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${apiTok}` },
      payload: { ops: [{ ...SLOT_OP, hour: 12 }], source: 'web-agent' },
    });
    expect(fake.statusCode).toBe(200);

    const rows = a.db.prepare('SELECT source FROM changes ORDER BY rowid').all() as {
      source: string;
    }[];
    expect(rows.map((r) => r.source)).toEqual(['web', 'dsh', 'api', 'api']);
    await a.app.close();
  });

  it('dryRun 不写入，changeId=null，返回 preview', async () => {
    const a = await makeApp();
    const { token } = await a.loginToken();
    const r = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${token}` },
      payload: { ops: [SLOT_OP], dryRun: true },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { changeId: string | null; preview: unknown[] };
    expect(body.changeId).toBeNull();
    expect(body.preview.length).toBe(1);
    expect(a.db.prepare('SELECT COUNT(*) AS n FROM changes').get()).toEqual({ n: 0 });
    expect(a.db.prepare('SELECT COUNT(*) AS n FROM slots').get()).toEqual({ n: 0 });
    await a.app.close();
  });
});

describe('agent 权限（docs/04 §2）', () => {
  it('agent 撤销 owner 的 change → 403；owner 可撤销 agent 的', async () => {
    const a = await makeApp({ agent: true });
    const { token: agentTok } = await a.loginToken(AGENT.username, AGENT.password, 'dsh');
    const byAgent = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${agentTok}` },
      payload: { ops: [{ ...SLOT_OP, hour: 14 }] },
    });
    expect(byAgent.statusCode).toBe(200);

    const { cookie } = await a.loginCookie();
    const byOwner = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [{ ...SLOT_OP, hour: 15 }] },
    });
    const ownerChange = (byOwner.json() as { changeId: string }).changeId;

    const denied = await a.inject({
      method: 'POST',
      url: `/api/changes/${ownerChange}/undo`,
      headers: { authorization: `Bearer ${agentTok}` },
      payload: {},
    });
    expect(denied.statusCode).toBe(403);

    // agent 撤销自己的可以
    const agentChange = (byAgent.json() as { changeId: string }).changeId;
    const selfUndo = await a.inject({
      method: 'POST',
      url: `/api/changes/${agentChange}/undo`,
      headers: { authorization: `Bearer ${agentTok}` },
      payload: {},
    });
    expect(selfUndo.statusCode).toBe(200);

    // owner 撤销 agent 的另一条也可以
    const byAgent2 = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${agentTok}` },
      payload: { ops: [{ ...SLOT_OP, hour: 16 }] },
    });
    const agentChange2 = (byAgent2.json() as { changeId: string }).changeId;
    const ownerUndo = await a.inject({
      method: 'POST',
      url: `/api/changes/${agentChange2}/undo`,
      headers: { cookie, ...CSRF },
      payload: {},
    });
    expect(ownerUndo.statusCode).toBe(200);
    await a.app.close();
  });

  it('agent bearer 访问 /api/export 与 /api/auth/sessions → 403；owner 可用', async () => {
    const a = await makeApp({ agent: true });
    const { token: agentTok } = await a.loginToken(AGENT.username, AGENT.password);
    const e = await a.inject({
      method: 'GET',
      url: '/api/export',
      headers: { authorization: `Bearer ${agentTok}` },
    });
    expect(e.statusCode).toBe(403);
    const s = await a.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { authorization: `Bearer ${agentTok}` },
    });
    expect(s.statusCode).toBe(403);

    const { cookie } = await a.loginCookie();
    const eo = await a.inject({ method: 'GET', url: '/api/export', headers: { cookie } });
    expect(eo.statusCode).toBe(200);
    const payload = eo.json() as {
      exportedAt: number;
      tables: Record<string, unknown[]>;
    };
    expect(Object.keys(payload.tables).sort()).toEqual(
      [
        'days',
        'habits',
        'list_items',
        'movies',
        'months',
        'project_groups',
        'project_items',
        'projects',
        'readings',
        'slots',
        'todos',
        'years',
      ].sort(),
    );
    expect(payload.tables['users']).toBeUndefined();
    expect(eo.headers['content-disposition']).toContain('serai-agenda-');
    await a.app.close();
  });

  it('会话管理：owner 可列出与吊销；吊销后 bearer 失效', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const { token } = await a.loginToken(OWNER.username, OWNER.password, 'cli');
    const sid = (
      a.db.prepare("SELECT id FROM sessions WHERE kind='bearer'").get() as { id: string }
    ).id;
    const list = await a.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie },
    });
    expect(list.statusCode).toBe(200);
    const items = list.json() as { id: string }[];
    expect(items.some((s) => s.id === sid)).toBe(true);
    const del = await a.inject({
      method: 'DELETE',
      url: `/api/auth/sessions/${sid}`,
      headers: { cookie, ...CSRF },
    });
    expect(del.statusCode).toBe(204);
    const after = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${token}` },
      payload: { ops: [SLOT_OP] },
    });
    expect(after.statusCode).toBe(401);
    // 吊销不存在的会话 → 404
    const gone = await a.inject({
      method: 'DELETE',
      url: '/api/auth/sessions/nope',
      headers: { cookie, ...CSRF },
    });
    expect(gone.statusCode).toBe(404);
    await a.app.close();
  });
});

describe('users 同步（docs/10 §2.6）', () => {
  it('密码未变：重启（再次 sync）hash 不变、会话保留；密码变了：hash 变、全部会话失效', async () => {
    const a = await makeApp();
    const { syncUsersFromConfig } = await import('../../src/auth/users.js');
    const uid = userId(a.t, 'testuser');
    const before = a.db.prepare('SELECT pw_hash FROM users WHERE id = ?').get(uid) as {
      pw_hash: string;
    };
    const { token } = await a.loginToken();
    await syncUsersFromConfig(a.db, a.config, a.t.clock);
    const after = a.db.prepare('SELECT pw_hash FROM users WHERE id = ?').get(uid) as {
      pw_hash: string;
    };
    expect(after.pw_hash).toBe(before.pw_hash); // 不重哈希
    const ok = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${token}` },
      payload: { ops: [SLOT_OP] },
    });
    expect(ok.statusCode).toBe(200); // 会话保留

    // 改密码后再 sync：hash 变、sessions 清空
    a.config.owner.password = 'newpassword9999';
    await syncUsersFromConfig(a.db, a.config, a.t.clock);
    const after2 = a.db.prepare('SELECT pw_hash FROM users WHERE id = ?').get(uid) as {
      pw_hash: string;
    };
    expect(after2.pw_hash).not.toBe(before.pw_hash);
    expect(a.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    const dead = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${token}` },
      payload: { ops: [SLOT_OP] },
    });
    expect(dead.statusCode).toBe(401);
    // 新密码可登录
    const fresh = await a.loginCookie('testuser', 'newpassword9999');
    expect(fresh.status).toBe(200);
    await a.app.close();
  });
});

/**
 * G5 / P2-4：配置校验错误消息「只报变量名不报值」（docs/01 §4 / D8）。
 * 每个用例提交带 CANARY 标记的非法值，断言错误文本含变量名、不含提交值。
 */
describe('配置校验错误去值化（P2-4）', () => {
  function envWith(overrides: Record<string, string>): Record<string, string> {
    return {
      HOST: '127.0.0.1',
      PORT: '8080',
      USERNAME: 'testuser',
      PASSWORD: 'testpassword123',
      ...overrides,
    };
  }

  function messageOf(fn: () => unknown): string {
    try {
      fn();
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    throw new Error('期望 loadConfig 抛出，实际未抛出');
  }

  it('PUBLIC_ORIGINS 非法 URL：报变量名，不回显值（值可含 URL 内嵌凭据）', () => {
    const canary = 'CANARY_ORIGIN_9f3e_secret';
    const msg = messageOf(() =>
      loadConfig(envWith({ PUBLIC_ORIGINS: `https://user:${canary}@` })),
    );
    expect(msg).toContain('PUBLIC_ORIGINS');
    expect(msg).not.toContain(canary);
    expect(msg).not.toContain('user:');
  });

  it('TZ_NAME 非法时区：报变量名，不回显值', () => {
    const canary = 'CANARY/Zone_7a21';
    const msg = messageOf(() => loadConfig(envWith({ TZ_NAME: canary })));
    expect(msg).toContain('TZ_NAME');
    expect(msg).not.toContain(canary);
  });

  it('zod schema 失败聚合消息：只列变量名，不回显值', () => {
    const canary = 'CANARY_PORT_5d88';
    const msg = messageOf(() => loadConfig(envWith({ PORT: canary })));
    expect(msg).toContain('PORT');
    expect(msg).not.toContain(canary);
  });

  it('USERNAME 不合法：报变量名与规则，不回显值', () => {
    const canary = 'CANARY user!@#';
    const msg = messageOf(() => loadConfig(envWith({ USERNAME: canary })));
    expect(msg).toContain('USERNAME');
    expect(msg).not.toContain(canary);
  });

  it('PASSWORD 长度不足：报变量名，不回显值', () => {
    const canary = 'CAN7x';
    const msg = messageOf(() => loadConfig(envWith({ PASSWORD: canary })));
    expect(msg).toContain('PASSWORD');
    expect(msg).not.toContain(canary);
  });

  it('AGENT_PASSWORD 长度不足：报变量名，不回显值', () => {
    const canary = 'CANARY7';
    const msg = messageOf(() =>
      loadConfig(envWith({ AGENT_USERNAME: 'botuser', AGENT_PASSWORD: canary })),
    );
    expect(msg).toContain('AGENT_PASSWORD');
    expect(msg).not.toContain(canary);
  });

  it('PASSWORD 默认门槛：7 位被拒，8 位通过', () => {
    const msg = messageOf(() => loadConfig(envWith({ PASSWORD: 'abc1234' })));
    expect(msg).toContain('PASSWORD');
    expect(() => loadConfig(envWith({ PASSWORD: 'abcd1234' }))).not.toThrow();
  });

  it('PASSWORD_MIN_LEN=7：6 位被拒，7 位通过', () => {
    const msg = messageOf(() =>
      loadConfig(envWith({ PASSWORD: 'abc123', PASSWORD_MIN_LEN: '7' })),
    );
    expect(msg).toContain('PASSWORD');
    expect(() =>
      loadConfig(envWith({ PASSWORD: 'abc1234', PASSWORD_MIN_LEN: '7' })),
    ).not.toThrow();
  });

  it('PASSWORD_MIN_LEN 非法值：报变量名', () => {
    const msg = messageOf(() => loadConfig(envWith({ PASSWORD_MIN_LEN: '6' })));
    expect(msg).toContain('PASSWORD_MIN_LEN');
  });

  it('PASSWORD_MIN_LEN=7 时 AGENT_PASSWORD 门槛不放宽：7 位仍被拒', () => {
    const msg = messageOf(() =>
      loadConfig(
        envWith({
          PASSWORD_MIN_LEN: '7',
          AGENT_USERNAME: 'botuser',
          AGENT_PASSWORD: 'abc1234',
        }),
      ),
    );
    expect(msg).toContain('AGENT_PASSWORD');
  });});
