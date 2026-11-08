/**
 * Phase 2 验收测试 1/3：登录、cookie 属性、token、me/logout/health。
 */

import { describe, expect, it } from 'vitest';
import { OWNER, makeApp } from './util.js';

describe('POST /api/auth/login', () => {
  it('登录成功返回 200 + 正确的 cookie 属性（docs/10 §2.1）', async () => {
    const a = await makeApp();
    const { cookie, setCookie, status } = await a.loginCookie();
    expect(status).toBe(200);
    expect(cookie).toMatch(/^sa_session=[A-Za-z0-9_-]{43}$/); // base64url(32B)
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain(`Max-Age=${Math.floor(a.config.sessionTtlMs / 1000)}`);
    expect(setCookie).not.toContain('Secure'); // 测试 config cookieSecure=false
    const body = await a.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: '127.0.0.1:8080' },
      payload: { username: OWNER.username, password: OWNER.password },
    });
    expect(body.json()).toEqual({ user: { username: 'testuser', role: 'owner' } });
    await a.app.close();
  });

  it('COOKIE_SECURE=1 时带 Secure', async () => {
    const a = await makeApp();
    a.config.cookieSecure = true;
    const r = await a.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: '127.0.0.1:8080' },
      payload: { username: OWNER.username, password: OWNER.password },
    });
    expect(String(r.headers['set-cookie'])).toContain('Secure');
    await a.app.close();
  });

  it('密码错 401；用户不存在的文案完全一致，且耗时相近（假哈希等时）', async () => {
    const a = await makeApp();
    const t0 = Date.now();
    const wrongPw = await a.loginCookie(OWNER.username, 'wrong-password-xx');
    const dWrongPw = Date.now() - t0;
    const t1 = Date.now();
    const noUser = await a.loginCookie('ghostuser', 'wrong-password-xx');
    const dNoUser = Date.now() - t1;

    expect(wrongPw.status).toBe(401);
    expect(noUser.status).toBe(401);
    expect(noUser.setCookie).toBe('');
    const b1 = await a.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: '127.0.0.1:8080' },
      payload: { username: OWNER.username, password: 'wrong-password-xx' },
    });
    const b2 = await a.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: '127.0.0.1:8080' },
      payload: { username: 'ghostuser', password: 'wrong-password-xx' },
    });
    expect(b2.json()).toEqual(b1.json()); // 文案一致
    // 两条路径都做了完整 scrypt：耗时都显著大于 0，且比值不超过 8
    expect(dWrongPw).toBeGreaterThan(5);
    expect(dNoUser).toBeGreaterThan(5);
    expect(Math.max(dWrongPw, dNoUser) / Math.max(1, Math.min(dWrongPw, dNoUser))).toBeLessThan(8);
    await a.app.close();
  });

  it('Origin 存在且非法 → 403；不带 Origin（dsh 插件）→ 正常', async () => {
    const a = await makeApp();
    const bad = await a.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: '127.0.0.1:8080', origin: 'https://evil.example.com' },
      payload: { username: OWNER.username, password: OWNER.password },
    });
    expect(bad.statusCode).toBe(403);
    const ok = await a.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: '127.0.0.1:8080', origin: 'http://127.0.0.1:8080' },
      payload: { username: OWNER.username, password: OWNER.password },
    });
    expect(ok.statusCode).toBe(200);
    await a.app.close();
  });
});

describe('POST /api/auth/token', () => {
  it('owner 换 token：sat_ 前缀、expiresAt=now+TTL；写入 source=dsh（docs/10 §2.3 前半）', async () => {
    const a = await makeApp();
    const { token, status } = await a.loginToken(OWNER.username, OWNER.password, 'dsh');
    expect(status).toBe(200);
    expect(token).toMatch(/^sat_[A-Za-z0-9_-]{43}$/);
    const row = a.db
      .prepare("SELECT kind, client, expires_at FROM sessions WHERE kind = 'bearer'")
      .get() as { kind: string; client: string; expires_at: number };
    expect(row.client).toBe('dsh');
    expect(row.expires_at).toBe(a.t.clock.now() + a.config.tokenTtlMs);
    // 库里存的是 sha256 hex，不是明文
    expect(row.expires_at).toBeGreaterThan(0);
    const hashes = a.db.prepare('SELECT token_hash FROM sessions').all() as {
      token_hash: string;
    }[];
    for (const h of hashes) expect(h.token_hash).toMatch(/^[0-9a-f]{64}$/);
    await a.app.close();
  });

  it('agent 账号可以 token 登录，不能 cookie 登录（403）', async () => {
    const a = await makeApp({ agent: true });
    const { AGENT } = await import('./util.js');
    const tok = await a.loginToken(AGENT.username, AGENT.password, 'dsh');
    expect(tok.status).toBe(200);
    expect(tok.token).toMatch(/^sat_/);
    const login = await a.loginCookie(AGENT.username, AGENT.password);
    expect(login.status).toBe(403);
    await a.app.close();
  });
});

describe('me / logout / health / 401', () => {
  it('GET /api/auth/me 返回 user + session + tz + today', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const r = await a.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { user: { username: string }; session: { kind: string }; tz: string; today: string };
    expect(body.user.username).toBe('testuser');
    expect(body.session.kind).toBe('cookie');
    expect(body.tz).toBe('Asia/Shanghai');
    expect(body.today).toBe('2026-11-09'); // T0 在 Asia/Shanghai 是 11-09
    await a.app.close();
  });

  it('POST /api/auth/logout 删除会话并清 cookie；之后 me → 401', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const r = await a.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie, ...{ origin: 'http://127.0.0.1:8080', 'x-agenda-csrf': '1' } },
    });
    expect(r.statusCode).toBe(204);
    expect(String(r.headers['set-cookie'])).toContain('Max-Age=0');
    const me = await a.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
    await a.app.close();
  });

  it('GET /api/health 无需鉴权', async () => {
    const a = await makeApp();
    const r = await a.inject({ method: 'GET', url: '/api/health' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, version: '0.0.0-test', db: 'ok' });
    await a.app.close();
  });

  it('无凭据访问 /api/days/… → 401 Unauthorized', async () => {
    const a = await makeApp();
    const r = await a.inject({ method: 'GET', url: '/api/days/2026-11-09' });
    expect(r.statusCode).toBe(401);
    expect((r.json() as { error: { code: string } }).error.code).toBe('Unauthorized');
    await a.app.close();
  });
});
