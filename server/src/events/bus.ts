/**
 * 进程内事件总线（docs/05 events/bus.ts）。
 * routes/events.ts 为每个 SSE 连接订阅一次，断开时取消订阅。
 */

import { EventEmitter } from 'node:events';
import type { Source } from '../ctx.js';

export type ChangeEventMsg = {
  type: 'change';
  changeId: string;
  scopes: string[];
  source: Source;
  originSession?: string;
};

export class EventBus {
  private readonly ee = new EventEmitter();

  constructor() {
    this.ee.setMaxListeners(100);
  }

  publish(e: ChangeEventMsg): void {
    this.ee.emit('change', e);
  }

  subscribe(fn: (e: ChangeEventMsg) => void): () => void {
    this.ee.on('change', fn);
    return () => {
      this.ee.off('change', fn);
    };
  }
}
