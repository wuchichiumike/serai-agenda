/**
 * 相似度工具（与 prototype/app.js 的 similarity() 行为一致，服务端 search 与
 * 网站 agent 规则后备共用，docs/05 query/search.ts §3）。
 */

/** 最长公共子串长度 */
export function longestCommonSubstring(a: string, b: string): number {
  let best = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      let k = 0;
      while (a[i + k] && a[i + k] === b[j + k]) k++;
      if (k > best) best = k;
    }
  }
  return best;
}

/** 模糊命中阈值：公共子串 ≥ 2（和 prototype 的 findEntry 一致） */
export const FUZZY_MIN_LCS = 2;

/** q 与候选文本是否构成模糊命中 */
export function fuzzyMatch(q: string, candidate: string): boolean {
  return longestCommonSubstring(q, candidate) >= FUZZY_MIN_LCS;
}
