/**
 * Op handler 注册表接口（docs/05 domain/apply.ts）。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { Op, OpPreview } from '@serai-agenda/shared';
import type { EntityKey, Row } from '../rows.js';

export type OpOf<K extends Op['op']> = Extract<Op, { op: K }>;

/** apply 期间回填的补充信息：positionAfter 重排波及的键与其写前快照（docs/03 §5） */
export type ApplyExtra = {
  keys: EntityKey[];
  before: Record<EntityKey, Row | null>;
};

export interface OpHandler<T extends Op = Op> {
  /** 这个 Op 会读写的实体键（写前快照 / 写后 diff 的范围） */
  touches(op: T, db: DatabaseSync): EntityKey[];
  /** 执行写入；created 收集服务端生成的 id（临时序号 → uuid） */
  apply(
    op: T,
    db: DatabaseSync,
    now: number,
    created: Record<string, string>,
    extra: ApplyExtra,
  ): void;
  /** 在 apply 之前调用，读的是旧值（docs/03 §7） */
  preview(op: T, db: DatabaseSync, today: string): OpPreview;
}
