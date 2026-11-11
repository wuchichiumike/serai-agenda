/**
 * agenda_* 工具（docs/08 §4）。
 *
 * 每个工具用 ctx.tools.register(defineTool({...})) 注册；参数写法与参照实现
 * （dsh-agent-teams 0.1.28）一致：`{ field: { type, required?, description, enum?, items? } }`。
 * `exec.signal` 透传给 AgendaClient。
 */

import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
import { OpsSchema } from '@serai-agenda/shared';
import type {
  ApplyOpsResponse,
  ChangeBrief,
  DayBrief,
  DayView,
  MonthView,
  Project,
  ProjectBrief,
  SearchResponse,
  UndoResponse,
  YearView,
} from '@serai-agenda/shared';
import type { AgendaClient } from './agenda-client.js';
import { AgendaError } from './agenda-client.js';
import type { Config } from './config.js';
import * as format from './format.js';
import { getQuickref, getStalenessNote } from './schema-sync.js';

/** 34 种 Op 的速查表（字段与 shared/ops.ts 的 zod schema 一致，docs/03 §1 + docs/PROJECT-REDESIGN 二期增补 + [MonthUx] habit.add/delete）。 */
export const OP_QUICKREF = `Op 速查表（ops 数组每一项形如 { "op": "...", ... }）：
- slot.set: date, hour(5-24), text            设置某小时格子（规范化后为空 = 删除）
- slot.clear: date, hour                       清空格子
- slot.move: date, hour, toDate, toHour, onConflict?(fail|overwrite|swap)
- day.patch: date, grid?, summary?, mood?(0-4|null), weather?(0-4|null)   至少一个字段
- month.patch: month(YYYY-MM), rate?(0-5), income?, expense?, balance?, saving?
- todo.add: month, text, id?, done?, after?(id|null=最前|缺省=末尾)
- todo.patch: id, text?/done?/month?           todo.delete: id
- todo.move: id, after(id|null)
- habit.patch: month, idx(0-3), name?          habit.check: month, idx, day(1-31), checked
- habit.add: month, name?, after?(0-3|null)    habit.delete: month, idx
- year.patch: year, planRate?, notes?, sentence?, moments?, momentsRate?
- list.add: year, list(wish|travel|shopping), text?, city?(travel), done?, id?, after?
- list.patch: id, text?/city?/done?            list.delete: id    list.move: id, after
- reading.add: year, title?, author?, rate?(0-5), note?, id?, after?
- reading.patch: id, title?/author?/rate?/note?   reading.delete: id
- movie.add: year, title?, released?, rate?, note?, id?, after?  movie.patch: id, title?/released?/rate?/note?  movie.delete: id
- project.create: title?, priority?(A|B|C), date?(date|null), id?
- project.patch: id, title?/priority?/date?/mood?/goals?/summary?/weekMask?(0-127)
- project.delete: id                           软删（归档）
- project.unarchive: id                        恢复已归档项目（清 deleted_at）
- project.hardDelete: id                       [v2] 物理删除（级联条目/组，可撤销还原整案）
- project.item: projectId, grp, idx, text?, done?   更新已存在的行（[v2] grp/idx 不限 3×5）
- project.item.add: projectId, grp, text?, done?    [v2] 组内追加行 idx=max+1
- project.item.remove: projectId, grp, idx     [v2] 删行不重排（允许空洞）
- project.group.add: projectId                 [v2] 新组 grp=max+1（只插组行）
- project.group: projectId, grp, title         [v2] 组小标题
id 字段是 UUID；新增时省略 id 由服务端生成。一次最多 200 个 Op。`;

const textOutput = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: { text: { type: 'string', required: true } },
  },
  render: (_args: unknown, value: JsonValue) => [
    { type: 'text' as const, text: (value as { text: string }).text },
  ],
} as const;

function errText(e: unknown): string {
  if (e instanceof AgendaError) {
    const detail =
      e.details !== undefined && Object.keys(e.details).length > 0
        ? `\n详情：${JSON.stringify(e.details)}`
        : '';
    return `SerAI Agenda 返回错误 [${e.code}]：${e.message}${detail}`;
  }
  if (e instanceof Error) {
    if (e.name === 'AbortError') throw e; // 调用取消：交给 registry
    return `SerAI Agenda 请求失败：${e.message}`;
  }
  return `SerAI Agenda 请求失败：${String(e)}`;
}

const DATE_DESC = '日期，格式 YYYY-MM-DD';

export function registerAgendaTools(ctx: Context, client: AgendaClient, config: Config): void {
  ctx.tools.register(defineTool({
    name: 'agenda_get_days',
    description: '读取一段日期的日程（每天一行，后跟 HH:00 内容列表；空的天显示「（无）」）。from 必填，to 缺省 = from 当天，区间最多 31 天。',
    parameters: {
      from: { type: 'string', required: true, description: `${DATE_DESC}，区间起点` },
      to: { type: 'string', description: `${DATE_DESC}，区间终点（含），缺省 = from` },
    },
    output: textOutput,
    async execute(args, exec) {
      try {
        const from = args.from;
        const to = args.to ?? from;
        const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000;
        if (!Number.isFinite(span) || span < 0) throw new Error('from 晚于 to 或日期非法');
        if (span + 1 > 31) throw new Error('区间最多 31 天，请分段查询');
        const data = await client.get<DayBrief[]>(
          `/api/days?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
          exec.signal,
        );
        return { text: format.days(data) };
      } catch (e) {
        return { text: errText(e) };
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'agenda_get_day_detail',
    description: '读取某一天的完整视图：整点日程、方格区备忘、小结、心情、天气（中文名称）。',
    parameters: {
      date: { type: 'string', required: true, description: DATE_DESC },
    },
    output: textOutput,
    async execute(args, exec) {
      try {
        const data = await client.get<DayView>(`/api/days/${encodeURIComponent(args.date)}`, exec.signal);
        return { text: format.dayDetail(data) };
      } catch (e) {
        return { text: errText(e) };
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'agenda_find',
    description: '全文搜索日程/待办/清单/项目/阅读/电影，返回命中列表（每条带 kind、日期、时段、id）。',
    parameters: {
      query: { type: 'string', required: true, description: '搜索关键词' },
      from: { type: 'string', description: `限定起始日期，${DATE_DESC}` },
      to: { type: 'string', description: `限定结束日期，${DATE_DESC}` },
    },
    output: textOutput,
    async execute(args, exec) {
      try {
        const q = new URLSearchParams({ q: args.query, limit: '20' });
        if (args.from !== undefined) q.set('from', args.from);
        if (args.to !== undefined) q.set('to', args.to);
        const data = await client.get<SearchResponse>(`/api/search?${q.toString()}`, exec.signal);
        return { text: format.hits(data.hits) };
      } catch (e) {
        return { text: errText(e) };
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'agenda_get_month',
    description: '读取某月计划：待办（带 id 和完成状态）、习惯卡片（0..4 张，可增删，按 idx 升序允许空洞）的名称与打卡天数、收支四项、完成度。',
    parameters: {
      month: { type: 'string', required: true, description: '月份，格式 YYYY-MM' },
    },
    output: textOutput,
    async execute(args, exec) {
      try {
        const data = await client.get<MonthView>(`/api/months/${encodeURIComponent(args.month)}`, exec.signal);
        return { text: format.month(data) };
      } catch (e) {
        return { text: errText(e) };
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'agenda_get_year',
    description: '读取某年计划：心愿/旅行/购物清单（带 id）、阅读、电影、年度一词/备注、统计。',
    parameters: {
      year: { type: 'integer', required: true, description: '年份，如 2026' },
    },
    output: textOutput,
    async execute(args, exec) {
      try {
        const data = await client.get<YearView>(`/api/years/${encodeURIComponent(String(args.year))}`, exec.signal);
        return { text: format.year(data) };
      } catch (e) {
        return { text: errText(e) };
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'agenda_list_projects',
    description: '列出所有项目（标题、优先级、截止日、进度、id），按排序位置排列；输出尾行附「已归档 N 个」。',
    parameters: {},
    output: textOutput,
    async execute(_args, exec) {
      try {
        const data = await client.get<ProjectBrief[]>('/api/projects', exec.signal);
        // [Project-redesign p2] 归档 = 软删复用；归档计数同步进输出尾行
        const archived = await client
          .get<ProjectBrief[]>('/api/projects?archived=1', exec.signal)
          .catch(() => [] as ProjectBrief[]);
        return { text: format.projects(data, archived.length) };
      } catch (e) {
        return { text: errText(e) };
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'agenda_get_project',
    description: '读取一个项目的完整内容：目标、分组清单（组标题 + 组内条目，带勾选状态）、总结。',
    parameters: {
      id: { type: 'string', required: true, description: '项目 id（UUID，来自 agenda_list_projects）' },
    },
    output: textOutput,
    async execute(args, exec) {
      try {
        const data = await client.get<Project>(`/api/projects/${encodeURIComponent(args.id)}`, exec.signal);
        return { text: format.project(data) };
      } catch (e) {
        return { text: errText(e) };
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'agenda_apply',
    description: `对日程/计划执行一组写操作（Op）。可先 dry_run=true 只预览不写入。${OP_QUICKREF}`,
    parameters: {
      ops: {
        type: 'array',
        required: true,
        items: { type: 'json' },
        description: 'Op 列表（见描述中的速查表），1–200 项',
      },
      summary: { type: 'string', description: '本次改动的一句话说明（≤120 字），缺省由服务端生成' },
      dry_run: { type: 'boolean', description: 'true = 只返回预览不写入。默认 false' },
    },
    output: textOutput,
    async execute(args, exec) {
      // [DefectFix-DG4] 落后提示逐次前置；速查表走运行时快照（schema-sync），
      // 工具描述注册期仍用捆绑常量 OP_QUICKREF（G2 元测试比对的是常量，不得改动）。
      const note = getStalenessNote();
      const withNote = (text: string) => (note === null ? text : `${note}\n${text}`);
      try {
        const parsed = OpsSchema.safeParse(args.ops);
        if (!parsed.success) {
          const issues = parsed.error.issues
            .map((i) => `- ${i.path.join('.') || '(root)'}: ${i.message}`)
            .join('\n');
          return { text: withNote(`ops 校验失败，未发送请求：\n${issues}\n\n${getQuickref()}`) };
        }
        const forced = config.confirmWrites;
        const body: Record<string, unknown> = { ops: parsed.data };
        if (args.summary !== undefined) body['summary'] = args.summary;
        body['dryRun'] = forced ? true : (args.dry_run ?? false);
        const data = await client.post<ApplyOpsResponse>('/api/ops', body, exec.signal);
        let text = format.applyResult(data);
        if (forced) {
          // D8：本配置下 body.dryRun 恒为 true，提示不得再指向 dry_run=false（同配置重试仍只预览）。
          text += '\n\n（confirmWrites 已开启：本配置下所有调用一律强制 dry run，以上只是预览，未写入。请向用户展示 preview；如需写入请在关闭 confirmWrites 后重试。）';
        } else if (args.dry_run === true) {
          text += '\n\n（以上是 dry run 预览；确认无误后用 dry_run=false 正式写入。）';
        }
        return { text: withNote(text) };
      } catch (e) {
        return { text: withNote(errText(e)) };
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'agenda_undo',
    description: '撤销一次改动（change_id 来自 agenda_apply / agenda_recent_changes）。返回新的撤销 change_id，撤销本身也可再撤销。数据已被后续修改时会返回 UndoConflict 并列出冲突的键，转述给用户确认后再用 force=true。',
    parameters: {
      change_id: { type: 'string', required: true, description: '要撤销的 change id' },
      force: { type: 'boolean', description: 'true = 忽略 UndoConflict 强制撤销。默认 false' },
    },
    output: textOutput,
    async execute(args, exec) {
      try {
        const data = await client.post<UndoResponse>(
          `/api/changes/${encodeURIComponent(args.change_id)}/undo`,
          args.force === true ? { force: true } : {},
          exec.signal,
        );
        return {
          text: `已撤销 ${args.change_id}。撤销记录 change_id=${data.changeId}（涉及 ${data.scopes.length} 处数据，可用 agenda_undo 再撤销这条撤销）。`,
        };
      } catch (e) {
        if (e instanceof AgendaError && e.code === 'UndoConflict') {
          const keys = (e.details?.['keys'] as unknown[] | undefined) ?? [];
          return {
            text: `撤销冲突：这些数据在你上次看到之后又被改过：\n${JSON.stringify(keys, null, 2)}\n请先向用户确认，确认后用 force=true 重新调用。`,
          };
        }
        return { text: errText(e) };
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'agenda_recent_changes',
    description: '列出最近的改动：dsh 来源的全部（最多 limit 条）+ 其它来源的最近 5 条，带时间、摘要、id、是否可撤销。',
    parameters: {
      limit: { type: 'integer', description: 'dsh 来源条目的上限，默认 10' },
    },
    output: textOutput,
    async execute(args, exec) {
      try {
        const limit = Math.max(1, Math.min(50, args.limit ?? 10));
        const data = await client.get<{ items: ChangeBrief[] }>(
          `/api/changes?limit=${encodeURIComponent(String(limit + 10))}`,
          exec.signal,
        );
        return { text: format.changes(data.items, { dshLimit: limit, otherLimit: 5 }) };
      } catch (e) {
        return { text: errText(e) };
      }
    },
  }));
}
