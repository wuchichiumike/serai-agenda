/**
 * G5 / P2-3：openDb 磁盘库 chmod 600 硬性要求的故障注入测试。
 * 约定：不依赖测试运行用户的文件系统权限（用注入点制造失败），
 * 验证错误传播、cause 保留、连接清理与内存库分支不受影响。
 */

import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../../src/db/open.js';

const tmpDirs: string[] = [];
function tmpFile(name = 'agenda.db'): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'serai-g5-open-'));
  tmpDirs.push(dir);
  return path.join(dir, name);
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('openDb chmod 失败行为（P2-3）', () => {
  it('chmod 抛 EPERM → openDb 抛出含「600」类别的错误，cause 保留，连接已关闭', () => {
    const file = tmpFile();
    const eperm = Object.assign(new Error('EPERM: operation not permitted'), {
      code: 'EPERM',
    });
    const closeSpy = vi.spyOn(DatabaseSync.prototype, 'close');
    let err: unknown;
    try {
      openDb(file, {
        chmod: () => {
          throw eperm;
        },
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('600');
    expect((err as Error).cause).toBe(eperm);
    // 资源清理：为本次打开创建的连接被关闭
    expect(closeSpy).toHaveBeenCalledTimes(1);
    const closed = closeSpy.mock.contexts[0] as DatabaseSync;
    expect(closed.isOpen).toBe(false);
  });

  it('成功路径：chmod 以 0o600 对磁盘文件调用', () => {
    const file = tmpFile();
    const chmod = vi.fn();
    const db = openDb(file, { chmod });
    expect(chmod).toHaveBeenCalledTimes(1);
    expect(chmod).toHaveBeenCalledWith(file, 0o600);
    db.close();
  });

  it('默认实现（无注入）：磁盘库打开后文件权限为 600', () => {
    const file = tmpFile();
    const db = openDb(file);
    db.exec('CREATE TABLE t(x)');
    db.close();
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it(':memory: 跳过 chmod 分支：注入的失败 chmod 不影响内存库打开', () => {
    const chmod = vi.fn(() => {
      throw new Error('must not be called');
    });
    const db = openDb(':memory:', { chmod });
    expect(chmod).not.toHaveBeenCalled();
    db.exec('SELECT 1');
    db.close();
  });
});
