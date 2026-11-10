/**
 * 读取路由（docs/04 §3 读取）。日期参数非法 → 400；
 * 年份超出 YEAR_MIN..YEAR_MAX → 400。
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  YEAR_MAX,
  YEAR_MIN,
  isValidYmd,
  isValidMonth,
  todayYmd,
} from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { AppError } from '../errors.js';
import { requireAuth } from '../http/guards.js';
import { tx } from '../db/tx.js';
import { getDayView, getDayBriefs } from '../query/day.js';
import { getMonthView, seedMonthOnRead } from '../query/month.js';
import { getYearView } from '../query/year.js';
import { listProjects, getProject } from '../query/project.js';
import { getCalendarMarks } from '../query/calendar.js';
import { search } from '../query/search.js';

const MAX_DAYS_RANGE = 62;

function needYmd(s: string, name: string): string {
  if (!isValidYmd(s)) throw new AppError('ValidationError', `${name} 不是合法日期`);
  return s;
}

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000;
}

export function registerReadRoutes(app: FastifyInstance, ctx: AppCtx): void {
  const auth = { preHandler: requireAuth(ctx) };

  app.get('/api/days/:date', auth, (req: FastifyRequest) => {
    const { date } = req.params as { date: string };
    return getDayView(ctx.db, needYmd(date, 'date'));
  });

  app.get('/api/days', auth, (req: FastifyRequest) => {
    const q = req.query as { from?: string; to?: string };
    if (!q.from || !q.to) throw new AppError('ValidationError', '需要 from 和 to');
    const from = needYmd(q.from, 'from');
    const to = needYmd(q.to, 'to');
    const span = daysBetween(from, to);
    if (span < 0) throw new AppError('ValidationError', 'from 晚于 to');
    if (span + 1 > MAX_DAYS_RANGE) {
      throw new AppError('ValidationError', `区间最长 ${MAX_DAYS_RANGE} 天`);
    }
    return getDayBriefs(ctx.db, from, to);
  });

  app.get('/api/months/:month', auth, (req: FastifyRequest) => {
    const { month } = req.params as { month: string };
    if (!isValidMonth(month)) throw new AppError('ValidationError', 'month 不是合法的 YYYY-MM');
    // [MonthUx 需求①] 读取时幂等物化 3 条真实 TO DO 空行（见 query/month.ts 注释）
    tx(ctx.db, () => seedMonthOnRead(ctx.db, month, ctx.clock.now()));
    return getMonthView(ctx.db, month);
  });

  app.get('/api/years/:year', auth, (req: FastifyRequest) => {
    const { year } = req.params as { year: string };
    const n = Number(year);
    if (!Number.isInteger(n) || n < YEAR_MIN || n > YEAR_MAX) {
      throw new AppError('ValidationError', `year 需在 ${YEAR_MIN}..${YEAR_MAX}`);
    }
    return getYearView(ctx.db, n);
  });

  app.get('/api/projects', auth, (req: FastifyRequest) => {
    // [Project-redesign p2] ?archived=1 → 归档组（软删行）；缺省 = 活跃列表
    const q = req.query as { archived?: string };
    return listProjects(ctx.db, { archived: q.archived === '1' });
  });

  app.get('/api/projects/:id', auth, (req: FastifyRequest) => {
    const { id } = req.params as { id: string };
    return getProject(ctx.db, id);
  });

  app.get('/api/calendar/marks', auth, (req: FastifyRequest) => {
    const q = req.query as { from?: string; to?: string };
    if (!q.from || !q.to) throw new AppError('ValidationError', '需要 from 和 to');
    const from = needYmd(q.from, 'from');
    const to = needYmd(q.to, 'to');
    if (daysBetween(from, to) < 0) throw new AppError('ValidationError', 'from 晚于 to');
    return { dates: getCalendarMarks(ctx.db, from, to) };
  });

  app.get('/api/search', auth, (req: FastifyRequest) => {
    const q = req.query as { q?: string; from?: string; to?: string; limit?: string };
    const query = q.q ?? '';
    let from: string | undefined;
    let to: string | undefined;
    if (q.from || q.to) {
      if (!q.from || !q.to) throw new AppError('ValidationError', 'from 和 to 需同时提供');
      from = needYmd(q.from, 'from');
      to = needYmd(q.to, 'to');
      if (daysBetween(from, to) < 0) throw new AppError('ValidationError', 'from 晚于 to');
    }
    const limit = Math.max(1, Math.min(Number(q.limit ?? 20) || 20, 100));
    return {
      hits: search(ctx.db, query, {
        from,
        to,
        limit,
        today: todayYmd(ctx.clock.now(), ctx.config.tzName),
      }),
    };
  });
}
