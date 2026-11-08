/**
 * 密码哈希（docs/05 auth/password.ts、docs/01 §5）。
 * scrypt N=2^15, r=8, p=1, keylen=64，盐 16 字节。
 * 存储格式：scrypt$15$8$1$<salt_b64>$<hash_b64>
 * 失败路径（用户不存在 / stored 非法）也对固定假哈希做一次完整计算，
 * 保证所有失败路径耗时一致（防用户枚举的时序侧信道）。
 */

import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const LOG_N = 15;
const R = 8;
const P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;
const SCRYPT_OPTS: ScryptOptions = { N: 1 << LOG_N, r: R, p: P, maxmem: 64 * 1024 * 1024 };

const HASH_RE = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9+/]+=*)\$([A-Za-z0-9+/]+=*)$/;

function scryptPromise(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const hash = await scryptPromise(plain, salt, KEY_LEN, SCRYPT_OPTS);
  return `scrypt$${LOG_N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

async function derive(
  plain: string,
  salt: Buffer,
  logN: number,
  r: number,
  p: number,
  keyLen: number,
): Promise<Buffer> {
  return scryptPromise(plain, salt, keyLen, {
    N: 1 << logN,
    r,
    p,
    maxmem: 64 * 1024 * 1024,
  });
}

/**
 * 固定的假哈希（合法格式、参数与真实哈希一致）。
 * 用户不存在时 verifyPassword(plain, DUMMY_HASH) 会做一次完整 scrypt 计算并返回 false。
 */
export const DUMMY_HASH: string =
  'scrypt$15$8$1$' +
  Buffer.from('0123456789abcdef', 'hex').toString('base64') +
  '$' +
  Buffer.alloc(KEY_LEN, 0xa5).toString('base64');

export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const m = HASH_RE.exec(stored ?? '');
  if (!m) {
    // stored 非法：对假哈希做一次完整计算，耗时与正常失败路径一致
    await verifyPassword(plain, DUMMY_HASH);
    return false;
  }
  const logN = Number(m[1]);
  const r = Number(m[2]);
  const p = Number(m[3]);
  if (logN < 1 || logN > 20 || !Number.isFinite(r) || !Number.isFinite(p)) {
    await verifyPassword(plain, DUMMY_HASH);
    return false;
  }
  const salt = Buffer.from(m[4]!, 'base64');
  const want = Buffer.from(m[5]!, 'base64');
  const got = await derive(plain, salt, logN, r, p, want.length || KEY_LEN);
  if (want.length !== got.length) return false;
  return timingSafeEqual(got, want);
}
