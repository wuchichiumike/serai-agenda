/**
 * 登录页（docs/06 §8）：居中 .sheet 卡片；401「用户名或密码错误」；
 * 429「尝试次数过多，请 N 分钟后再试」。没有注册和忘记密码入口。
 */

import * as api from './api.js';
import { ApiError } from './api.js';
import { t } from './i18n/index.js';

export function mount(onSuccess: () => void): void {
  const root = document.getElementById('root');
  if (!root) return;
  root.innerHTML = `
  <div class="login-wrap">
    <img class="login-logo" src="logo-lockup-v3.png?v=5" alt="SerAI Agenda" width="176" height="176" style="width:176px;height:176px">
    <div class="sheet">
      <div class="brand" style="padding-bottom:8px">
        <div>
          <div class="brand-name">SerAI Agenda</div>
          <div class="brand-sub">${t('login.subtitle')}</div>
        </div>
      </div>
      <form id="loginForm" autocomplete="on">
        <input id="loginUser" autocomplete="username" placeholder="${t('login.user')}" style="width:100%;margin-bottom:10px">
        <input id="loginPass" type="password" autocomplete="current-password" placeholder="${t('login.pass')}" style="width:100%;margin-bottom:12px">
        <button class="primary" type="submit" style="width:100%">${t('login.submit')}</button>
        <div class="login-err" id="loginErr" role="alert"></div>
      </form>
    </div>
  </div>`;
  const form = root.querySelector<HTMLFormElement>('#loginForm');
  const err = root.querySelector<HTMLElement>('#loginErr');
  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const username = (root.querySelector('#loginUser') as HTMLInputElement).value;
    const password = (root.querySelector('#loginPass') as HTMLInputElement).value;
    void api
      .post<{ user: { username: string } }>('api/auth/login', { username, password })
      .then(() => onSuccess())
      .catch((ex: unknown) => {
        if (!err) return;
        if (ex instanceof ApiError && ex.status === 401) {
          err.textContent = t('login.badCreds');
        } else if (ex instanceof ApiError && ex.status === 429) {
          const sec = Number(ex.details['retryAfterSec'] ?? 0);
          const min = Math.max(1, Math.ceil(sec / 60));
          err.textContent = t('login.tooMany', { n: min });
        } else {
          err.textContent =
            ex instanceof Error ? ex.message : t('login.fail');
        }
      });
  });
  (root.querySelector('#loginUser') as HTMLInputElement)?.focus();
}
