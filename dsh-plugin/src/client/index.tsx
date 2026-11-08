/**
 * 浏览器面板（docs/08 §6，config.panel=true 时配合 proxy.ts 生效）：
 * 右侧栏「Agenda」标签页，内嵌网站（同源反代，免登录）。
 * 对话功能不在面板里——网站 agent 路由被代理层拒绝，对话由 dsh 自己承担。
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis';
// 类型侧声明合并：sidebarRight / sidebarRightTabs / slots / locale
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import { useEffect, useState } from 'react';

const TAB_ID = 'serai-agenda';
const TAB_KIND = 'serai-agenda';
const LOCALE_NS = 'seraiAgenda';
const APP_BASE = '/plugins/serai-agenda/app';

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** SerAI Agenda 面板文案。 */
    seraiAgenda: 'title';
  }
}

export const inject = ['slots', 'locale'];

interface MeResponse {
  today: string;
}

function AgendaPanel(): JSX.Element {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`${APP_BASE}/api/auth/me`)
      .then((r) => (r.ok ? (r.json() as Promise<MeResponse>) : null))
      .then((data) => {
        if (alive && data?.today !== undefined) setToday(data.today);
      })
      .catch(() => {
        /* 服务未启动：iframe 自己显示错误 */
      });
    return () => {
      alive = false;
    };
  }, []);
  const src = today === null ? `${APP_BASE}/?embed=1` : `${APP_BASE}/?embed=1#/day/${today}`;
  return (
    <iframe
      src={src}
      title="SerAI Agenda"
      style={{ border: 0, width: '100%', height: '100%', display: 'block' }}
    />
  );
}

export function apply(ctx: ClientContext): void {
  ctx.effect(
    () => ctx.locale.register(LOCALE_NS, {
      zh: { title: 'Agenda' },
      en: { title: 'Agenda' },
    }),
    'serai-agenda: locale',
  );
  // 宿主没有右侧栏（headless / 旧版布局）时整段不生效。
  ctx.inject(['sidebarRight', 'sidebarRightTabs'], (native) => {
    const t = native.locale.bind(LOCALE_NS);
    native.effect(() => native.sidebarRightTabs.register({
      id: TAB_ID,
      kind: TAB_KIND,
      title: () => t('title'),
    }));
    native.slots.inject('sidebar.right.pane.tab', () => {
      const dispose = native.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        locale: LOCALE_NS,
      }, AgendaPanel);
      return () => dispose();
    });
  });
}
