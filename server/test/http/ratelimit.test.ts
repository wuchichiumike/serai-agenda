/**
 * Phase 2 验收测试 2：限流双阈值（docs/01 §5、docs/10 §2.2）。
 */

import { describe, expect, it } from 'vitest';
import { OWNER, makeApp } from './util.js';

async function fail(a: Awaited<ReturnType<typeof makeApp>>, username = OWNER.username) {
  return a.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { host: '127.0.0.1:8080' },
    payload: { username, password: 'definitely-wrong-1' },
  });
}

describe('登录限流', () => {
  it('同一 (IP, 用户名) 第 6 次失败返回 429 + retryAfterSec；15 分钟后可再试', async () => {
    const a = await makeApp();
    for (let i = 0; i < 5; i++) {
      const r = await fail(a);
      expect(r.statusCode).toBe(401);
    }
    const sixth = await fail(a);
    expect(sixth.statusCode).toBe(429);
    const body = sixth.json() as { error: { code: string; details: { retryAfterSec: number } } };
    expect(body.error.code).toBe('TooManyAttempts');
    expect(body.error.details.retryAfterSec).toBeGreaterThan(14 * 60);
    expect(body.error.details.retryAfterSec).toBeLessThanOrEqual(15 * 60);

    // 正确密码在锁定期内也被拒
    const blocked = await a.loginCookie();
    expect(blocked.status).toBe(429);

    // 时钟前进 15 分钟后可以再次尝试（并成功）
    a.t.clock.advance(15 * 60_000 + 1000);
    const after = await a.loginCookie();
    expect(after.status).toBe(200);
    await a.app.close();
  });

  it('跨 IP 累计 20 次失败也锁（用户名维度阈值）', async () => {
    const a = await makeApp({ logLevel: 'silent' });
    const { checkLoginAllowed, recordLoginFailure } = await import('../../src/auth/ratelimit.js');
    const now = () => a.t.clock.now();
    for (let i = 0; i < 19; i++) {
      recordLoginFailure(a.db, { now }, OWNER.username, `10.0.0.${i}`);
      expect(checkLoginAllowed(a.db, { now }, OWNER.username, `10.1.0.${i}`).ok).toBe(true);
    }
    recordLoginFailure(a.db, { now }, OWNER.username, '10.0.0.19');
    const gate = checkLoginAllowed(a.db, { now }, OWNER.username, '10.2.0.0');
    expect(gate.ok).toBe(false);
    await a.app.close();
  });

  it('登录成功清空该 (IP, 用户名) 的失败记录', async () => {
    const a = await makeApp();
    for (let i = 0; i < 4; i++) await fail(a);
    const ok = await a.loginCookie();
    expect(ok.status).toBe(200);
    const rows = a.db
      .prepare("SELECT COUNT(*) AS n FROM login_failures WHERE username = 'testuser'")
      .get() as { n: number };
    expect(rows.n).toBe(0);
    await a.app.close();
  });
});
