/**
 * [DefectFix-G6 P2-7] deploy/newsyslog/serai-agenda.conf 语法静态校验。
 * 依据 man 5 newsyslog.conf（macOS）：字段序 name [owner:group] mode count size when flags，
 * 字段以空白切分、无转义（路径不得含空格），size 纯数字按 KB 计，logfile_name 不展开 ~。
 * 注意：这是对模板文本的结构检查，不等同于 newsyslog -n dry-run（该命令需 root，
 * 本环境无法执行）；平台级 dry-run 验证状态见交付记录。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CONF = fileURLToPath(
  new URL('../../../deploy/newsyslog/serai-agenda.conf', import.meta.url),
);

const VALID_FLAGS = new Set(['b', 'c', 'd', 'e', 'g', 'j', 'n', 'p', 'r', 't', 'u', 'x', 'y', 'z', '-']);

function dataLines(): string[] {
  return readFileSync(CONF, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}

describe('newsyslog conf 模板语法（[DefectFix-G6 P2-7]）', () => {
  it('存在数据行且每行恰为 7 个空白分隔字段', () => {
    const lines = dataLines();
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.split(/\s+/)).toHaveLength(7);
    }
  });

  it('字段序合法：绝对路径 / owner:group / mode / count / size / when / flags', () => {
    for (const line of dataLines()) {
      const [name = '', owner = '', mode = '', count = '', size = '', when = '', flags = ''] =
        line.split(/\s+/);
      // logfile_name：绝对路径（root 守护进程不展开 ~），且不含空格（7 字段切分已保证）
      expect(name.startsWith('/')).toBe(true);
      expect(name).not.toMatch(/^~(\/|$)/);
      // 模板占位符形态：/Users/<user>/...
      expect(name).toContain('/Users/<user>/');
      // owner:group：':' 必须存在（man：留空也必须有冒号）
      expect(owner).toMatch(/^<user>:admin$/);
      // mode：3 位八进制
      expect(mode).toMatch(/^[0-7]{3}$/);
      // count：非负整数
      expect(count).toMatch(/^\d+$/);
      // size：纯数字 KB 或 *（10240 = 10 MiB）
      expect(size).toMatch(/^(\d+|\*)$/);
      // when：* 表示仅按 size 轮转
      expect(when).toBe('*');
      // flags：合法字符组合（大小写不敏感，源码 tolowerch 解析）
      for (const ch of flags) expect(VALID_FLAGS.has(ch.toLowerCase())).toBe(true);
    }
  });

  it('含空格目录用 G 模式 + ? 通配表达（无转义残留），压缩归档 J，应用日志 N 不发 SIGHUP', () => {
    const lines = dataLines();
    for (const line of lines) {
      const fields = line.split(/\s+/);
      const f0 = fields[0] ?? '';
      const f6 = fields[6] ?? '';
      expect(f0).toMatch(/SerAI\?Agenda\//); // 空格由 ? 匹配，反斜杠转义已移除
      expect(f6).toContain('N'); // 无 pidfile 时不向 syslogd 发默认 SIGHUP
      expect(f6).toMatch(/[JB]/);
      expect(f6).toContain('G'); // 含空格目录经 glob 匹配
    }
  });

  it('文件内 <user> 占位符与安装提示一致（替换全部 <user> 即可安装）', () => {
    const text = readFileSync(CONF, 'utf8');
    expect(text).toContain('全部 <user> 替换');
    expect(text).toContain('/etc/newsyslog.conf'); // macOS 只读主配置，非 drop-in 目录
    expect(text).not.toContain('/etc/newsyslog.d/serai-agenda.conf');
    // 数据行里除 <user> 外无其他占位符
    for (const line of dataLines()) {
      expect(line.replace(/<user>/g, '')).not.toMatch(/<[a-z_]+>/);
    }
  });
});
