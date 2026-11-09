/**
 * 登录页（docs/06 §8）：居中 .sheet 卡片；401「用户名或密码错误」；
 * 429「尝试次数过多，请 N 分钟后再试」。没有注册和忘记密码入口。
 */

import * as api from './api.js';
import { ApiError } from './api.js';

export function mount(onSuccess: () => void): void {
  const root = document.getElementById('root');
  if (!root) return;
  root.innerHTML = `
  <div class="login-wrap">
    <img class="login-logo" src="logo-320.png" alt="SerAI Agenda" width="120" height="120">
    <div class="sheet">
      <div class="brand" style="padding-bottom:8px">
        <div>
          <div class="brand-name">SerAI Agenda</div>
          <div class="brand-sub">登录</div>
        </div>
      </div>
      <form id="loginForm" autocomplete="on">
        <input id="loginUser" autocomplete="username" placeholder="用户名" style="width:100%;margin-bottom:10px">
        <input id="loginPass" type="password" autocomplete="current-password" placeholder="密码" style="width:100%;margin-bottom:12px">
        <button class="primary" type="submit" style="width:100%">登录</button>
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
          err.textContent = '用户名或密码错误';
        } else if (ex instanceof ApiError && ex.status === 429) {
          const sec = Number(ex.details['retryAfterSec'] ?? 0);
          const min = Math.max(1, Math.ceil(sec / 60));
          err.textContent = `尝试次数过多，请 ${min} 分钟后再试`;
        } else {
          err.textContent =
            ex instanceof Error ? ex.message : '登录失败，请稍后再试';
        }
      });
  });
  (root.querySelector('#loginUser') as HTMLInputElement)?.focus();
}
