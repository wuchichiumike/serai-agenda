/**
 * 把读视图压缩成适合模型阅读的文本（docs/08 §4 format.*）。
 * 纯函数，不发请求。
 */

import type {
  ApplyOpsResponse,
  ChangeBrief,
  DayBrief,
  DayView,
  MonthView,
  OpPreview,
  Project,
  ProjectBrief,
  SearchHit,
  YearView,
} from '@serai-agenda/shared';

/** 长文本压成单行并截断（默认 60 字，超出加 …），用于列表行的备注类字段 */
function clip(s: string, max = 60): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

const MOOD_CN = ['开心', '不错', '一般', '低落', '烦躁'];
const WEATHER_CN = ['晴', '多云', '阴', '雨', '雪'];

const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function weekdayCn(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return WEEKDAY_CN[d.getUTCDay()] ?? '';
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

/** 每天一行，后面跟 `HH 内容` 列表；空的天写「（无）」（docs/08 §4） */
export function days(list: DayBrief[]): string {
  if (list.length === 0) return '（区间内没有任何日程）';
  return list
    .map((d) => {
      const head = `${d.date} ${weekdayCn(d.date)}`;
      if (!d.hasContent || d.slots.length === 0) return `${head}：（无）`;
      const slots = d.slots.map(([h, text]) => `  ${hourLabel(h)} ${text}`).join('\n');
      return `${head}：\n${slots}`;
    })
    .join('\n');
}

export function dayDetail(d: DayView): string {
  const lines: string[] = [`${d.date} ${weekdayCn(d.date)}`];
  const slots = Object.entries(d.slots)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([h, text]) => `  ${hourLabel(Number(h))} ${text}`);
  lines.push(`日程：${slots.length === 0 ? '（无）' : ''}`);
  lines.push(...slots);
  if (d.grid.trim() !== '') lines.push(`方格区：${d.grid}`);
  if (d.summary.trim() !== '') lines.push(`小结：${d.summary}`);
  const extras: string[] = [];
  if (d.mood !== null && d.mood >= 0) extras.push(`心情：${MOOD_CN[d.mood] ?? d.mood}`);
  if (d.weather !== null && d.weather >= 0) extras.push(`天气：${WEATHER_CN[d.weather] ?? d.weather}`);
  if (extras.length > 0) lines.push(extras.join('　'));
  return lines.join('\n');
}

const HIT_KIND_CN: Record<SearchHit['kind'], string> = {
  slot: '日程',
  todo: '待办',
  list: '清单',
  project: '项目',
  reading: '阅读',
  movie: '电影',
};

export function hits(list: SearchHit[]): string {
  if (list.length === 0) return '没有命中。';
  return list
    .map((h) => {
      const where = [h.date, h.hour !== undefined ? hourLabel(h.hour) : null]
        .filter(Boolean)
        .join(' ');
      const id = h.id !== undefined ? ` id=${h.id}` : '';
      return `- [${HIT_KIND_CN[h.kind]}]${where ? ` ${where}` : ''}${id} ${h.text}`;
    })
    .join('\n');
}

export function month(m: MonthView): string {
  const lines: string[] = [
    `${m.month} 月计划（完成度 ${m.rate}/5）`,
    `收支：收入 ${m.money.income || '—'}／支出 ${m.money.expense || '—'}／结余 ${m.money.balance || '—'}／储蓄 ${m.money.saving || '—'}`,
  ];
  lines.push(m.todos.length === 0 ? '待办：（无）' : '待办：');
  for (const t of m.todos) {
    lines.push(`  ${t.done ? '[x]' : '[ ]'} ${t.text} id=${t.id}`);
  }
  for (const h of m.habits) {
    if (h.name.trim() !== '') {
      lines.push(`习惯${h.idx + 1}：${h.name}（本月打卡 ${h.checked.length} 天）`);
    }
  }
  return lines.join('\n');
}

function listItems(items: YearView['wish'], label: string): string[] {
  const filled = items.filter((i) => i.text.trim() !== '' || i.city.trim() !== '');
  if (filled.length === 0) return [`${label}：（无）`];
  return [
    `${label}：`,
    ...filled.map((i) => {
      const done = i.done ? '[x] ' : '';
      const city = i.city.trim() !== '' ? `${i.city.trim()}：` : '';
      return `  ${done}${city}${i.text} id=${i.id}`;
    }),
  ];
}

export function year(v: YearView): string {
  const lines: string[] = [`**${v.year} 年**（计划完成度 ${v.planRate}/5）`];
  if (v.sentence.trim() !== '') lines.push(`年度一词：${v.sentence}`);
  lines.push(...listItems(v.wish, '心愿'));
  lines.push(...listItems(v.travel, '旅行'));
  lines.push(...listItems(v.shopping, '购物'));
  const readings = v.readings.filter((r) => r.title.trim() !== '');
  lines.push(
    readings.length === 0
      ? '阅读：（无）'
      : `阅读：\n${readings
          .map(
            (r) =>
              `  《${r.title}》${r.author ? ` ${r.author}` : ''}${r.rate > 0 ? ` ${r.rate}/5` : ''}${r.note.trim() !== '' ? ` 笔记：${clip(r.note, 60)}` : ''} id=${r.id}`,
          )
          .join('\n')}`,
  );
  const movies = v.movies.filter((m) => m.title.trim() !== '');
  lines.push(
    movies.length === 0
      ? '电影：（无）'
      : `电影：\n${movies
          .map(
            (m) =>
              `  《${m.title}》${m.released.trim() !== '' ? ` (${m.released.trim()})` : ''}${m.rate > 0 ? ` ${m.rate}/5` : ''}${m.note.trim() !== '' ? ` 观后感：${clip(m.note, 60)}` : ''} id=${m.id}`,
          )
          .join('\n')}`,
  );
  if (v.notes.trim() !== '') lines.push(`备注：${v.notes}`);
  lines.push(
    `统计：读书 ${v.stats.books} 本、电影 ${v.stats.movies} 部、城市 ${v.stats.cities} 个${v.stats.cityList.length > 0 ? `（${v.stats.cityList.join('、')}）` : ''}、心愿达成 ${v.stats.wishDone}/${v.stats.wishFilled}`,
  );
  return lines.join('\n');
}

export function projects(list: ProjectBrief[], archivedCount = 0): string {
  const tail = archivedCount > 0 ? `\n已归档 ${archivedCount} 个` : '';
  if (list.length === 0) return `（没有项目）${tail}`;
  return (
    list
      // [Project-v3] 与前端进度规则一致：filledCount==0（无任何已写入条目）不显示进度
      .map(
        (p) =>
          `- [${p.priority}] ${p.title || '（未命名）'}${p.date ? ` 截止 ${p.date}` : ''}${
            p.filledCount > 0 ? ` 进度 ${p.doneCount}/${p.filledCount}` : ''
          } id=${p.id}`,
      )
      .join('\n') + tail
  );
}

const GRP_CN = ['任务分解', '进展记录', '备注'];

export function project(p: Project): string {
  const lines: string[] = [
    `项目「${p.title || '（未命名）'}」[${p.priority}]${p.date ? ` 截止 ${p.date}` : ''} id=${p.id}`,
  ];
  if (p.goals.trim() !== '') lines.push(`目标：${p.goals}`);
  // [Project-v2 p1] 组模型：组小标题优先，空标题回退旧默认名/第N组
  for (const g of p.groups) {
    const filled = g.items.filter((it) => it.text.trim() !== '');
    if (filled.length === 0) continue;
    const name = g.title.trim() !== '' ? g.title : (GRP_CN[g.grp] ?? `第${g.grp + 1}组`);
    lines.push(`${name}：`);
    for (const it of filled) {
      lines.push(`  [${it.done ? 'x' : ' '}] (${g.grp},${it.idx}) ${it.text}`);
    }
  }
  if (p.summary.trim() !== '') lines.push(`总结：${p.summary}`);
  return lines.join('\n');
}

const PREVIEW_KIND_CN: Record<OpPreview['kind'], string> = {
  add: '新增',
  mod: '修改',
  del: '删除',
  move: '移动',
  todo: '待办',
};

/** 渲染成和网站提案卡片相同的「新增/修改/删除/移动」文字列表（docs/08 §4） */
export function preview(list: OpPreview[]): string {
  if (list.length === 0) return '（无变化）';
  return list
    .map((p) => {
      let line = `- [${PREVIEW_KIND_CN[p.kind]}] ${p.label}`;
      if (p.before !== undefined && p.after !== undefined) line += `：${p.before} → ${p.after}`;
      else if (p.after !== undefined) line += `：${p.after}`;
      else if (p.before !== undefined) line += `：${p.before}`;
      if (p.warn !== undefined) line += `（${p.warn}）`;
      return line;
    })
    .join('\n');
}

/**
 * [DefectFix-DG3G7 · D7] 执行事实与调用方说明分离。
 * summary 是调用方自述（缺省时服务端按 ops 生成），服务端不核验其内容；
 * 写入证据只认上方 preview 的逐条事实，成功分支不再输出「已写入：{summary}」背书。
 */
export function applyResult(r: ApplyOpsResponse): string {
  const lines: string[] = [];
  lines.push(preview(r.preview));
  if (r.changeId === null) {
    lines.push('（dry run：未写入）');
  } else if (r.noop) {
    lines.push(`无实际变化。change_id=${r.changeId}`);
  } else {
    if (r.preview.length === 0) {
      lines.push(`服务端未返回逐条事实（preview 为空），请勿据此宣称任何字段已写入。change_id=${r.changeId}（可用 agenda_undo 撤销）`);
    } else {
      lines.push(`以上 preview 为服务端逐条执行事实（条目级，不保证逐字段展示），写入内容以各行为准。change_id=${r.changeId}（可用 agenda_undo 撤销）`);
    }
    lines.push(`参考摘要（调用方说明，服务端不核验其内容）：${r.summary}`);
  }
  return lines.join('\n');
}

export function changes(items: ChangeBrief[], opts: { dshLimit: number; otherLimit: number }): string {
  if (items.length === 0) return '（没有变更记录）';
  const dsh = items.filter((c) => c.source === 'dsh').slice(0, opts.dshLimit);
  const other = items.filter((c) => c.source !== 'dsh').slice(0, opts.otherLimit);
  const fmt = (c: ChangeBrief) => {
    const at = new Date(c.at).toISOString().replace('T', ' ').slice(0, 16);
    const flags = [c.undoable ? '可撤销' : null, c.undoneBy ? '已撤销' : null].filter(Boolean).join(',');
    return `- ${at} [${c.source}] ${c.summary}${flags ? ` (${flags})` : ''} id=${c.id}`;
  };
  const lines: string[] = [];
  if (dsh.length > 0) lines.push('本会话（dsh）的改动：', ...dsh.map(fmt));
  if (other.length > 0) lines.push('其它来源的最近改动：', ...other.map(fmt));
  if (lines.length === 0) return '（没有变更记录）';
  return lines.join('\n');
}
