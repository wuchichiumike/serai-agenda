/**
 * Phase 6 自检 / 验收辅助（docs/09 §3 SSE 验收同款）：/api/events 真 TCP 长连接保活。
 * 60s 内应收到 ≥2 个 25s ping 且连接不断（5 分钟版把 SECONDS 调大）。
 * 用法：SECONDS=300 PORT=18977 node --env-file=.env server/scripts/ops-sse-keepalive.mts
 */
const PORT = process.env['PORT'] ?? '18977';
const DURATION = Number(process.env['SECONDS'] ?? '60');
const BASE = `http://127.0.0.1:${PORT}`;

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: BASE, 'x-agenda-csrf': '1' },
  body: JSON.stringify({
    username: process.env['USERNAME'],
    password: process.env['PASSWORD'],
  }),
});
if (login.status !== 200) {
  console.error(`login ${login.status}`);
  process.exit(1);
}
const cookie = (login.headers.getSetCookie?.()[0] ?? '').split(';')[0];

const ac = new AbortController();
const t0 = Date.now();
const res = await fetch(`${BASE}/api/events`, {
  headers: { cookie },
  signal: ac.signal,
});
if (res.status !== 200) {
  console.error(`events ${res.status}`);
  process.exit(1);
}
const rd = res.body!.getReader();
const dec = new TextDecoder();
let buf = '';
let pings = 0;
let events = 0;
const deadline = t0 + DURATION * 1000;
try {
  while (Date.now() < deadline) {
    const left = deadline - Date.now();
    const p = rd.read();
    const raced = await Promise.race([
      p.then((v) => ({ v })),
      new Promise<{ v: null }>((r) => setTimeout(() => r({ v: null }), Math.max(50, left))),
    ]);
    if (raced.v === null) {
      p.then((v) => {
        if (v.value) buf += dec.decode(v.value, { stream: true });
      }).catch(() => undefined);
      continue;
    }
    const { done, value } = raced.v;
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (chunk.includes(': ping')) pings++;
      else if (chunk.startsWith('event:')) events++;
    }
  }
} finally {
  ac.abort();
}
const secs = Math.round((Date.now() - t0) / 1000);
console.log(`SSE ${secs}s: pings=${pings} events=${events} 连接${secs >= DURATION ? '保持' : '断开'}`);
// 判分线（OPS-1，qa t13）：第 N 次 ping 落在 t0+25N，截止边界上的那一次会被
// 循环条件（Date.now() < deadline）切掉——SECONDS=300 实际只收 11 次。
// 用 floor((DURATION-1)/25)：300s→11、120s→4、60s→2（60s 版行为不变）。
if (secs >= DURATION && pings >= Math.max(1, Math.floor((DURATION - 1) / 25))) {
  console.log('PASS');
  process.exit(0);
}
console.log('FAIL');
process.exit(1);
