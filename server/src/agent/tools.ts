/**
 * agent 工具（docs/07 §2）。读工具立即执行、结果作为 tool 消息回传；
 * 写工具 propose_changes 只生成提案；update_persona 例外直接写库
 * （persona 是 agent 自身设置，非业务数据，见 07 §2 的有意偏差注释）。
 * 参数解析/校验失败不抛错，
 * 以 {"error","issues"} 作为工具结果返回让模型自纠；结果 >8000 字符截断。
 */

import { z } from 'zod';
import {
  OpSchema,
  isValidYmd,
  todayYmd,
  type ProposalView,
} from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { AppError } from '../errors.js';
import { getDayBriefs, getDayView } from '../query/day.js';
import { getMonthView } from '../query/month.js';
import { getYearView } from '../query/year.js';
import { listProjects, getProject } from '../query/project.js';
import { search } from '../query/search.js';
import { createProposal } from './proposals.js';
import { setPersona } from './persona.js';
import type { ToolSpec } from './llm.js';

export type TurnState = {
  conversationId: string;
  messageId: string;
  proposalCount: number;
};

const RESULT_MAX = 8000;

const DateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isValidYmd);
const MonthStr = z.string().regex(/^\d{4}-\d{2}$/);

const GetDays = z
  .object({ from: DateStr, to: DateStr })
  .refine(
    (a) => {
      const days =
        (Date.parse(`${a.to}T00:00:00Z`) - Date.parse(`${a.from}T00:00:00Z`)) /
          86400000 +
        1;
      return days >= 1 && days <= 14;
    },
    { message: '区间不合法：to 必须不早于 from，且不超过 14 天' },
  );
const GetDayDetail = z.object({ date: DateStr });
const FindEntries = z.object({
  query: z.string().min(1).max(100),
  from: DateStr.optional(),
  to: DateStr.optional(),
});
const GetMonth = z.object({ month: MonthStr });
const GetYear = z.object({ year: z.int().min(1970).max(2100) });
const Empty = z.object({});
const GetProjectArgs = z.object({ id: z.uuid() });
const FreeSlots = z.object({
  date: DateStr,
  from: z.int().min(0).max(23).default(8),
  to: z.int().min(1).max(24).default(22),
});
const ProposeChanges = z.object({
  summary: z.string().min(1).max(80),
  ops: z.array(z.unknown()).min(1).max(200),
});
const UpdatePersona = z
  .object({
    name: z.string().max(40).optional(),
    notes: z.string().max(2000).optional(),
    reason: z.string().max(200).optional(),
  })
  .refine((a) => a.name !== undefined || a.notes !== undefined, {
    message: '至少提供 name 或 notes 之一',
  });

export function toolSpecs(): ToolSpec[] {
  const opJson = z.toJSONSchema(OpSchema) as Record<string, unknown>;
  return [
    {
      type: 'function',
      function: {
        name: 'get_days',
        description: '读取一段日期（最多 14 天）的每日安排，每天的整点槽位完整返回。',
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'YYYY-MM-DD' },
            to: { type: 'string', description: 'YYYY-MM-DD' },
          },
          required: ['from', 'to'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_day_detail',
        description: '读取某一天的完整视图：槽位、方格区、小结、心情、天气。',
        parameters: {
          type: 'object',
          properties: { date: { type: 'string', description: 'YYYY-MM-DD' } },
          required: ['date'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'find_entries',
        description: '全局搜索（槽位/待办/清单/项目/书目/影片），返回前 10 条。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            from: { type: 'string', description: 'YYYY-MM-DD，可选' },
            to: { type: 'string', description: 'YYYY-MM-DD，可选' },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_month',
        description: '读取某月计划：todos、habits、money（不含逐日数据）。',
        parameters: {
          type: 'object',
          properties: { month: { type: 'string', description: 'YYYY-MM' } },
          required: ['month'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_year',
        description: '读取某年：心愿/旅行/购物/阅读/电影清单与只读统计。',
        parameters: {
          type: 'object',
          properties: { year: { type: 'integer' } },
          required: ['year'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_projects',
        description: '列出全部项目（不含条目详情），输出尾行附「已归档 N 个」。',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_project',
        description: '读取一个项目的完整数据（分组：组标题 + 组内条目，带勾选状态）。',
        parameters: {
          type: 'object',
          properties: { id: { type: 'string', format: 'uuid' } },
          required: ['id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'free_slots',
        description: '返回某天 [from, to] 区间内没有安排的整点小时（默认 8–22）。',
        parameters: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'YYYY-MM-DD' },
            from: { type: 'integer', description: '默认 8' },
            to: { type: 'integer', description: '默认 22' },
          },
          required: ['date'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'propose_changes',
        description:
          '生成一份变更提案（不直接写入）。先用读工具确认现状，每轮最多调用一次。',
        parameters: {
          type: 'object',
          properties: {
            summary: { type: 'string', maxLength: 80, description: '一句话说明要做什么' },
            ops: {
              type: 'array',
              minItems: 1,
              maxItems: 200,
              items: opJson,
            },
          },
          required: ['summary', 'ops'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_persona',
        description:
          '更新助手自身的人格设置（直接生效，不走提案）：name 为助手名字（空串 = 清除名字，回落默认「日程助理」），notes 为偏好备忘（完整替换旧文，不是追加）。当用户给助手起名字/改称呼（如「以后你就叫小爱」），或表达长期偏好（语气、风格、对你的要求，如「说话温柔点」「叫我老板」）时调用；更新 notes 时把已有备忘与新偏好合并后整体传入，一次调用合并多项变更。',
        parameters: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              maxLength: 40,
              description: '助手名字；空串恢复默认自称',
            },
            notes: {
              type: 'string',
              maxLength: 2000,
              description: '偏好备忘全文（覆盖旧值）',
            },
            reason: {
              type: 'string',
              maxLength: 200,
              description: '一句话说明本次变更的依据',
            },
          },
        },
      },
    },
  ];
}

function errContent(e: z.ZodError): string {
  return JSON.stringify({
    error: '参数校验失败',
    issues: e.issues.map((i) => ({ path: i.path, message: i.message })),
  });
}

function ok(data: unknown): { content: string } {
  let s = JSON.stringify(data);
  if (s.length > RESULT_MAX)
    s = JSON.stringify({ truncated: true, data: s.slice(0, RESULT_MAX) });
  return { content: s };
}

export async function runTool(
  ctx: AppCtx,
  name: string,
  argsJson: string,
  turn: TurnState,
): Promise<{ content: string; proposal?: ProposalView }> {
  let raw: unknown;
  try {
    raw = argsJson === '' ? {} : JSON.parse(argsJson);
  } catch (e) {
    return {
      content: JSON.stringify({
        error: '参数不是合法 JSON',
        issues: [{ message: e instanceof Error ? e.message : String(e) }],
      }),
    };
  }
  const today = todayYmd(ctx.clock.now(), ctx.config.tzName);
  try {
    switch (name) {
      case 'get_days': {
        const a = GetDays.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        return ok(getDayBriefs(ctx.db, a.data.from, a.data.to));
      }
      case 'get_day_detail': {
        const a = GetDayDetail.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        return ok(getDayView(ctx.db, a.data.date));
      }
      case 'find_entries': {
        const a = FindEntries.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        return ok(
          search(ctx.db, a.data.query, {
            from: a.data.from,
            to: a.data.to,
            limit: 10,
            today,
          }),
        );
      }
      case 'get_month': {
        const a = GetMonth.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        const m = getMonthView(ctx.db, a.data.month);
        return ok({ month: m.month, rate: m.rate, money: m.money, todos: m.todos, habits: m.habits });
      }
      case 'get_year': {
        const a = GetYear.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        const y = getYearView(ctx.db, a.data.year);
        return ok({
          year: y.year,
          planRate: y.planRate,
          notes: y.notes,
          sentence: y.sentence,
          moments: y.moments,
          momentsRate: y.momentsRate,
          wish: y.wish,
          travel: y.travel,
          shopping: y.shopping,
          readings: y.readings,
          movies: y.movies,
          stats: y.stats,
        });
      }
      case 'list_projects': {
        const a = Empty.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        // [Project-redesign p2] 输出尾行报归档数（归档 = 软删复用，见 docs/PROJECT-REDESIGN）
        const active = listProjects(ctx.db);
        const n = listProjects(ctx.db, { archived: true }).length;
        return { content: `${JSON.stringify(active)}\n已归档 ${n} 个` };
      }
      case 'get_project': {
        const a = GetProjectArgs.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        return ok(getProject(ctx.db, a.data.id));
      }
      case 'free_slots': {
        const a = FreeSlots.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        const { date, from, to } = a.data;
        if (to < from)
          return { content: JSON.stringify({ error: 'to 必须不早于 from', issues: [] }) };
        const view = getDayView(ctx.db, date);
        const busy = new Set(
          Object.keys(view.slots)
            .map(Number)
            .filter((h) => (view.slots[String(h)] ?? '').trim() !== ''),
        );
        const free: number[] = [];
        for (let h = from; h <= to; h++) if (!busy.has(h)) free.push(h);
        return ok({ date, from, to, free });
      }
      case 'propose_changes': {
        const a = ProposeChanges.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        if (turn.proposalCount >= 1)
          return {
            content: JSON.stringify({
              error: '本轮已生成提案，请等待用户确认',
              issues: [],
            }),
          };
        try {
          const proposal = createProposal(ctx, {
            conversationId: turn.conversationId,
            messageId: turn.messageId,
            ops: a.data.ops,
            summary: a.data.summary,
          });
          turn.proposalCount += 1;
          return {
            content: JSON.stringify({
              proposalId: proposal.id,
              status: proposal.status,
              items: proposal.preview.length,
              message: '提案已生成，等待用户在界面上确认',
            }),
            proposal,
          };
        } catch (e) {
          if (e instanceof AppError)
            return {
              content: JSON.stringify({ error: e.message, issues: [], code: e.code }),
            };
          if (e instanceof z.ZodError) return { content: errContent(e) };
          throw e;
        }
      }
      case 'update_persona': {
        const a = UpdatePersona.safeParse(raw);
        if (!a.success) return { content: errContent(a.error) };
        // 对 07 §2「写工具只生成提案」的有意偏差：persona 是 agent 自身设置，
        // 不是日程业务数据（D9 只约束业务数据），直接写库生效。
        const p = setPersona(ctx.db, ctx.clock, {
          name: a.data.name,
          notes: a.data.notes,
        });
        return {
          content: JSON.stringify({ ok: true, name: p.name, notes: p.notes }),
        };
      }
      default:
        return {
          content: JSON.stringify({ error: `未知工具 ${name}`, issues: [] }),
        };
    }
  } catch (e) {
    // 读工具的 NotFound / ValidationError 等也回传给模型，不打断回合
    if (e instanceof AppError)
      return {
        content: JSON.stringify({ error: e.message, issues: [], code: e.code }),
      };
    throw e;
  }
}
