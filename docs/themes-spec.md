# SerAI Agenda 新主题配色与纹理规格（d / e / f / g / h）

> 基线 `4696eca`。色值真源 `web/src/styles.css`：`:root` = A 米纸、`html[data-theme='b']` 霜蓝瓷、`html[data-theme='c']` 夜墨。
> 本文件只定义规格，**不改代码、不改 i18n、不动部署**；落地由实现任务按 §6 清单执行。
> 硬约束：纹理 CSS-only（禁止外部图片/新依赖）、WCAG AA。§4 的对比度全部为按 WCAG 2.1 公式实测值，非估算。

## 0 变量口径（与现有三套逐项对齐）

现有三套共用 46 个变量：**37 项色值**（`--paper`…`--on-ink-mute`，含 rgba 玻璃/遮罩）+ **9 项结构令牌**（`--radius`、`--shadow`、`--lift-shadow`、`--lift-shadow-2`、`--fab-shadow`、`--seg-shadow`、`--focus-rgb`、`--font`、`--serif`）。

- B / C 不重定义 `--blue`、`--font`（继承 `:root`）；新主题为免歧义，**46 项全部显式给出**（§3）。
- A 组存在若干不达 AA 的既有偏差（`--ink-3` 2.42:1、`--on-accent` 3.50:1、`--warm` 2.82:1，B/C 的 `--on-ink-mute` 也不达标，见 §4.4）。本次**不修改旧主题**，新主题一律按 §4.1 达标。
- `--on-ink-mute` 是「`--ink` 底色上的三级文字」令牌：浅色主题取浅灰，深色主题必须取**深灰**（C 取了 `--ink-2` 值，实测 1.85:1 不可读，新主题 h 纠正为 `#5a6470`）。

## 1 五套主题总览

| 代码 | 中文名 | 英文标识 | 主底 | 强调 | 纹理 | `--radius` |
| --- | --- | --- | --- | --- | --- | --- |
| d | 燕麦亚麻 | Oat Linen | `#f1ece2` | `#3f5a76` | 亚麻平纹（经纬 + 纬节） | 12px |
| e | 雾青水彩 | Mist Watercolor | `#e9f0ee` | `#146e6b` | 水彩晕染（4 团径向） | 18px |
| f | 竹青条纹 | Bamboo Stripe | `#f1f2e3` | `#4f702f` | 竹纤维斜纹（115° 细条 + 竹节） | 10px |
| g | 樱雾花笺 | Sakura Petal | `#f9eef0` | `#a3456b` | 樱花花瓣点（84px SVG 瓦片） | 16px |
| h | 墨靛呢格 | Indigo Tweed | `#12171f` | `#d9b47c` | 格纹呢料（金线经纬 + 绒面噪点） | 12px |

色相分布：暖中性（d）、青绿（e）、黄绿（f）、玫粉（g）、深靛（h，第二套深色，用于与 C 的暖黑区分）。

## 2 逐套规格

### d 燕麦亚麻 / Oat Linen

**意境**：把日程写在燕麦色亚麻布上，靛蓝是缝线，赭石是划重点的铅笔。
**代表 HEX**：主底 `#f1ece2` · 强调 `#3f5a76` · 文字 `#2d2823`
**色卡渐变**（`.theme-d .swatch`，固定 HEX，勿用 `var()`）：
```css
linear-gradient(135deg, #f1ece2 0 33%, #3f5a76 33% 66%, #925b1b 66% 100%)
```
**结构令牌取舍**：`--radius: 12px`（亚麻有折角，取中圆角）；`--shadow` 暖灰、小扩散（布面平整不浮起）；`--serif` 宋体（延续 A 的手写纸感）；`--focus-rgb: 63, 90, 118`（= accent 分量）。
**纹理**：亚麻平纹。0°/90° 两组 1px 细线（4px 周期）构成经纬，叠 11px 周期、2px 宽的纬向粗节（slub）制造手感；alpha `.050 / .038 / .030`。
```css
html[data-theme='d'] body {
  background-image:
    repeating-linear-gradient(0deg, rgba(45, 40, 35, .050) 0 1px, transparent 1px 4px),
    repeating-linear-gradient(90deg, rgba(45, 40, 35, .038) 0 1px, transparent 1px 4px),
    repeating-linear-gradient(0deg, rgba(146, 91, 27, .030) 0 2px, transparent 2px 11px);
}
```
**避让**：无固定层，无需避让 topbar/tabbar；4px 周期在缩放屏可能轻微摩尔纹，若出现把周期改 5px（alpha 不变）。

### e 雾青水彩 / Mist Watercolor

**意境**：晨雾里的青瓷水彩，颜色是晕开的，不是画上去的。
**代表 HEX**：主底 `#e9f0ee` · 强调 `#146e6b` · 文字 `#1e2a29`
**色卡渐变**：
```css
linear-gradient(135deg, #e9f0ee 0 33%, #146e6b 33% 66%, #945c1e 66% 100%)
```
**结构令牌取舍**：`--radius: 18px`（晕染圆润）；`--shadow` 更大更淡（湿润扩散感）；`--serif` 宋体；`--focus-rgb: 20, 110, 107`。
**纹理**：水彩晕染。4 团大尺寸径向渐变，色标到 72–80% 已全透明，平铺无接缝；用不同尺寸 + 负偏移打散规律；alpha `.050 / .035 / .032 / .028`。
```css
html[data-theme='e'] body {
  background-image:
    radial-gradient(58% 46% at 18% 12%, rgba(20, 110, 107, .050), transparent 72%),
    radial-gradient(46% 40% at 86% 22%, rgba(148, 92, 30, .035), transparent 74%),
    radial-gradient(52% 44% at 32% 88%, rgba(20, 110, 107, .032), transparent 76%),
    radial-gradient(42% 36% at 76% 74%, rgba(30, 42, 41, .028), transparent 80%);
  background-size: 560px 520px, 480px 460px, 620px 560px, 420px 400px;
  background-position: 0 0, 140px 90px, -60px 40px, 260px 180px;
  background-repeat: repeat;
}
```
**避让**：径向层为背景层，随 body 滚动；玻璃浮层 alpha .92 会带出极淡色块，目测不脏即可。

### f 竹青条纹 / Bamboo Stripe

**意境**：新竹剖成的纤维条，一条一条，规整、干爽、有韧性。
**代表 HEX**：主底 `#f1f2e3` · 强调 `#4f702f` · 文字 `#262a1c`
**色卡渐变**：
```css
linear-gradient(135deg, #f1f2e3 0 33%, #4f702f 33% 66%, #96601f 66% 100%)
```
**结构令牌取舍**：`--radius: 10px`（条纹硬挺）；`--shadow` 最小扩散（薄片感）；`--serif` 宋体；`--focus-rgb: 79, 112, 47`。
**纹理**：竹纤维条纹。115° 主条纹 1px/7px，叠加 29px 周期的 2px 赭色「竹节」，再用 25° 极淡交叉线破掉单向呆板；alpha `.050 / .035 / .022`。
```css
html[data-theme='f'] body {
  background-image:
    repeating-linear-gradient(115deg, rgba(38, 42, 28, .050) 0 1px, transparent 1px 7px),
    repeating-linear-gradient(115deg, rgba(150, 96, 31, .035) 0 2px, transparent 2px 29px),
    repeating-linear-gradient(25deg, rgba(38, 42, 28, .022) 0 1px, transparent 1px 13px);
}
```
**避让**：1px 斜线穿过玻璃层会略降通透感；如实测发脏，把该主题 `--glass`/`--glass-2` alpha 由 .92/.94 提到 .95。

### g 樱雾花笺 / Sakura Petal

**意境**：淡粉信笺上落过一场樱花，五瓣花与散瓣停在同一层纸上。
**代表 HEX**：主底 `#f9eef0` · 强调 `#a3456b` · 文字 `#32262a`
**色卡渐变**：
```css
linear-gradient(135deg, #f9eef0 0 33%, #a3456b 33% 66%, #8e6121 66% 100%)
```
**结构令牌取舍**：`--radius: 16px`（花瓣圆）；`--shadow` 粉灰柔光；`--serif` 宋体；`--focus-rgb: 163, 69, 107`。
**纹理**：樱花花瓣点。84×84 内联 SVG 瓦片：1 朵五瓣花（5 个椭圆旋转 72°）+ 3 片散瓣 + 1 点金蕊，`fill-opacity .05`（花瓣）/`.045`（蕊）；只用基础图形，无 `filter`、无 `<use>`，Safari/Chrome 一致。
```css
html[data-theme='g'] body {
  background-image: url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='84'%20height='84'%20viewBox='0%200%2084%2084'%3E%3Cg%20fill='%23a3456b'%20fill-opacity='.05'%3E%3Cg%20transform='translate(26%2026)'%3E%3Cellipse%20cx='0'%20cy='-7.2'%20rx='2.7'%20ry='6.4'%20transform='rotate(0)'/%3E%3Cellipse%20cx='0'%20cy='-7.2'%20rx='2.7'%20ry='6.4'%20transform='rotate(72)'/%3E%3Cellipse%20cx='0'%20cy='-7.2'%20rx='2.7'%20ry='6.4'%20transform='rotate(144)'/%3E%3Cellipse%20cx='0'%20cy='-7.2'%20rx='2.7'%20ry='6.4'%20transform='rotate(216)'/%3E%3Cellipse%20cx='0'%20cy='-7.2'%20rx='2.7'%20ry='6.4'%20transform='rotate(288)'/%3E%3C/g%3E%3Cellipse%20cx='63'%20cy='52'%20rx='2.3'%20ry='5.6'%20transform='rotate(38%2063%2052)'/%3E%3Cellipse%20cx='16'%20cy='66'%20rx='2'%20ry='4.8'%20transform='rotate(-52%2016%2066)'/%3E%3Cellipse%20cx='58'%20cy='14'%20rx='1.8'%20ry='4.4'%20transform='rotate(104%2058%2014)'/%3E%3C/g%3E%3Ccircle%20cx='26'%20cy='26'%20r='1.2'%20fill='%238e6121'%20fill-opacity='.045'/%3E%3C/svg%3E");
  background-size: 84px 84px;
  background-repeat: repeat;
}
```
**避让**：84px 瓦片在宽屏会有可辨的重复节律，属纹理特征；若嫌规律可再加一层同图 `background-size: 118px 118px; background-position: 37px 21px`（同样 alpha）。
**等价未编码 SVG**（维护用，勿直接粘贴）：
```svg
<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84" viewBox="0 0 84 84">
  <g fill="#a3456b" fill-opacity=".05">
    <g transform="translate(26 26)">
      <ellipse cx="0" cy="-7.2" rx="2.7" ry="6.4" transform="rotate(0)"/>
      <ellipse cx="0" cy="-7.2" rx="2.7" ry="6.4" transform="rotate(72)"/>
      <ellipse cx="0" cy="-7.2" rx="2.7" ry="6.4" transform="rotate(144)"/>
      <ellipse cx="0" cy="-7.2" rx="2.7" ry="6.4" transform="rotate(216)"/>
      <ellipse cx="0" cy="-7.2" rx="2.7" ry="6.4" transform="rotate(288)"/>
    </g>
    <ellipse cx="63" cy="52" rx="2.3" ry="5.6" transform="rotate(38 63 52)"/>
    <ellipse cx="16" cy="66" rx="2" ry="4.8" transform="rotate(-52 16 66)"/>
    <ellipse cx="58" cy="14" rx="1.8" ry="4.4" transform="rotate(104 58 14)"/>
  </g>
  <circle cx="26" cy="26" r="1.2" fill="#8e6121" fill-opacity=".045"/>
</svg>
```

### h 墨靛呢格 / Indigo Tweed

**意境**：深夜的靛蓝呢料，金线在经纬之间走成格，只有灯下才看得见。
**代表 HEX**：主底 `#12171f` · 强调 `#d9b47c` · 文字 `#e8edf4`
**色卡渐变**：
```css
linear-gradient(135deg, #12171f 0 33%, #d9b47c 33% 66%, #e09a72 66% 100%)
```
**结构令牌取舍**：`--radius: 12px`（呢料裁剪的挺括）；`--shadow` 走 C 的深色策略（纯黑加重）；`--serif` 宋体（同 C）；深色策略同 C：`--on-accent`/`--on-ink` 用纸色 `#12171f`，`--accent-deep` = `--accent`，`--warm-deep` = `--warm`，`--shimmer` 降到 `.06`。
**桌面浮层顶边高光**（C 有对应媒体查询，h 需同样一条）：
```css
@media (min-width: 769px) {
  html[data-theme="h"] .sheet-pop, html[data-theme="h"] .chat, html[data-theme="h"] .pop-card {
    box-shadow: var(--shadow), inset 0 1px 0 rgba(255, 255, 255, .04);
  }
}
```
**纹理**：格纹呢料。0°/90° 金线 1px/26px（`.050/.040`）+ 78px 周期宽白线 2px（`.035/.025`）+ 3px 周期绒面噪点（`.045`）；alpha 全 ≤ .05。
```css
html[data-theme='h'] body {
  background-image:
    repeating-linear-gradient(0deg, rgba(217, 180, 124, .050) 0 1px, transparent 1px 26px),
    repeating-linear-gradient(90deg, rgba(217, 180, 124, .040) 0 1px, transparent 1px 26px),
    repeating-linear-gradient(0deg, rgba(255, 255, 255, .035) 0 2px, transparent 2px 78px),
    repeating-linear-gradient(90deg, rgba(255, 255, 255, .025) 0 2px, transparent 2px 78px),
    radial-gradient(rgba(255, 255, 255, .045) .6px, transparent 1.2px);
  background-size: auto, auto, auto, auto, 3px 3px;
}
```
**避让**：`--glass` alpha .92 的顶栏/底栏在深底上几乎不透纹理；需目测 FAB 与 tabbar 交界处不发灰。格线若偏硬，整组降到 `.04/.03`（对比度只会更好）。

## 3 变量矩阵（每列即一套完整变量表，46 项）

### 3.1 色值令牌（37）

| 令牌 | d 燕麦亚麻 | e 雾青水彩 | f 竹青条纹 | g 樱雾花笺 | h 墨靛呢格 |
| --- | --- | --- | --- | --- | --- |
| `--paper` | `#f1ece2` | `#e9f0ee` | `#f1f2e3` | `#f9eef0` | `#12171f` |
| `--paper-2` | `#f7f3ea` | `#f2f7f5` | `#f7f8ec` | `#fdf6f7` | `#161c26` |
| `--card` | `#fdfaf4` | `#fbfdfc` | `#fcfdf5` | `#fffafb` | `#1d242f` |
| `--ink` | `#2d2823` | `#1e2a29` | `#262a1c` | `#32262a` | `#e8edf4` |
| `--ink-2` | `#645c50` | `#4e615f` | `#5a6247` | `#6b5459` | `#b3bcc9` |
| `--ink-3` | `#827968` | `#677976` | `#77805f` | `#8a7278` | `#8a95a3` |
| `--line` | `#e3dacb` | `#d7e3df` | `#dfe3ca` | `#eedddf` | `#2b3441` |
| `--dot` | `#d2c6b1` | `#c3d3ce` | `#cbd2b0` | `#e2cbd0` | `#3f4a59` |
| `--accent` | `#3f5a76` | `#146e6b` | `#4f702f` | `#a3456b` | `#d9b47c` |
| `--accent-soft` | `#e2e8ef` | `#d7ece9` | `#e6eed6` | `#f7dde6` | `#32291c` |
| `--warm` | `#925b1b` | `#945c1e` | `#96601f` | `#8e6121` | `#e09a72` |
| `--warm-soft` | `#f8e9d3` | `#f7e6d2` | `#f6e8d4` | `#f8ead3` | `#3a2a21` |
| `--blue` | `#4e6b83` | `#407077` | `#546d81` | `#65678b` | `#8fb0cf` |
| `--on-accent` | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff` | `#12171f` |
| `--on-ink` | `#f7f3ea` | `#f2f7f5` | `#f7f8ec` | `#fdf6f7` | `#12171f` |
| `--danger` | `#9b3b2c` | `#a13f35` | `#94402c` | `#8f3a35` | `#e4918c` |
| `--danger-soft` | `#f7ddd5` | `#f4ddd8` | `#f5ddd6` | `#f7dcda` | `#3a2422` |
| `--hover` | `#eae3d6` | `#e0eae6` | `#e7ebd6` | `#f1dfe1` | `#202834` |
| `--hover-2` | `#eae2d3` | `#e0eae6` | `#e6ead6` | `#f0dde0` | `#202834` |
| `--chip-bg` | `#eae3d5` | `#e4ebe8` | `#e8ead9` | `#f0e3e4` | `#232b37` |
| `--press-bg` | `#e7dfd0` | `#dae6e2` | `#e3e6d2` | `#eedbdd` | `#262f3c` |
| `--press-bg-2` | `#ded4c1` | `#cfdcd8` | `#d8dcc2` | `#e6ced2` | `#2b3441` |
| `--flash-bg` | `#efe0c2` | `#dcebe6` | `#e9e7c4` | `#f4e3c8` | `#3a3222` |
| `--accent-deep` | `#2b4055` | `#0d4f4d` | `#35501f` | `#7a2547` | `#d9b47c` |
| `--warm-deep` | `#7a4a13` | `#7d4a11` | `#74450f` | `#6f4a12` | `#e09a72` |
| `--ink-hover` | `#443d34` | `#31403e` | `#3c4130` | `#473a3e` | `#d3dae4` |
| `--mod-bg` | `#e3e7e9` | `#dfe7ea` | `#e0e6e2` | `#e6e3ea` | `#232c36` |
| `--mod-fg` | `#465a63` | `#3f5a63` | `#40594b` | `#514a63` | `#9fc0dd` |
| `--danger-line` | `#edc9c0` | `#e9c5be` | `#e9c6bd` | `#ecc7c4` | `#5a3733` |
| `--on-ink-mute` | `#b6ac9c` | `#a9b7b4` | `#b3baa1` | `#bfa9ae` | `#5a6470` |
| `--overlay` | `rgba(20, 18, 15, .36)` | `rgba(20, 18, 15, .36)` | `rgba(20, 18, 15, .36)` | `rgba(20, 18, 15, .36)` | `rgba(0, 0, 0, .60)` |
| `--shimmer` | `rgba(255, 255, 255, .65)` | `rgba(255, 255, 255, .65)` | `rgba(255, 255, 255, .65)` | `rgba(255, 255, 255, .70)` | `rgba(255, 255, 255, .06)` |
| `--glass` | `rgba(247, 243, 234, .92)` | `rgba(242, 247, 245, .92)` | `rgba(247, 248, 236, .92)` | `rgba(253, 246, 247, .92)` | `rgba(22, 28, 38, .92)` |
| `--glass-2` | `rgba(253, 250, 244, .94)` | `rgba(251, 253, 252, .94)` | `rgba(252, 253, 245, .94)` | `rgba(255, 250, 251, .94)` | `rgba(22, 28, 38, .94)` |
| `--glass-border` | `rgba(58, 46, 32, .10)` | `rgba(24, 52, 48, .10)` | `rgba(40, 44, 28, .10)` | `rgba(58, 38, 42, .10)` | `rgba(255, 255, 255, .07)` |
| `--scrim` | `rgba(38, 32, 24, .32)` | `rgba(18, 34, 32, .32)` | `rgba(34, 38, 24, .32)` | `rgba(44, 30, 33, .32)` | `rgba(0, 0, 0, .60)` |
| `--scrim-soft` | `rgba(38, 32, 24, .28)` | `rgba(18, 34, 32, .28)` | `rgba(34, 38, 24, .28)` | `rgba(44, 30, 33, .28)` | `rgba(0, 0, 0, .55)` |

### 3.2 结构与非色令牌（9）

| 令牌 | d | e | f | g | h |
| --- | --- | --- | --- | --- | --- |
| `--radius` | `12px` | `18px` | `10px` | `16px` | `12px` |
| `--shadow` | `0 1px 2px rgba(58,46,32,.05), 0 6px 22px rgba(58,46,32,.07)` | `0 1px 2px rgba(24, 52, 48, .05), 0 10px 30px rgba(24, 52, 48, .07)` | `0 1px 2px rgba(40, 44, 28, .05), 0 5px 18px rgba(40, 44, 28, .06)` | `0 1px 2px rgba(58, 38, 42, .05), 0 8px 26px rgba(58, 38, 42, .06)` | `0 1px 2px rgba(0, 0, 0, .50), 0 10px 32px rgba(0, 0, 0, .45)` |
| `--lift-shadow` | `0 -8px 30px rgba(38, 32, 24, .15)` | `0 -8px 30px rgba(18, 34, 32, .15)` | `0 -8px 30px rgba(34, 38, 24, .15)` | `0 -8px 30px rgba(44, 30, 33, .15)` | `0 -8px 30px rgba(0, 0, 0, .50)` |
| `--lift-shadow-2` | `0 -8px 30px rgba(38, 32, 24, .18)` | `0 -8px 30px rgba(18, 34, 32, .18)` | `0 -8px 30px rgba(34, 38, 24, .18)` | `0 -8px 30px rgba(44, 30, 33, .18)` | `0 -8px 30px rgba(0, 0, 0, .55)` |
| `--fab-shadow` | `0 6px 20px rgba(45, 40, 32, .28)` | `0 6px 20px rgba(24, 52, 48, .28)` | `0 6px 20px rgba(40, 44, 28, .28)` | `0 6px 20px rgba(50, 38, 42, .28)` | `0 6px 20px rgba(0, 0, 0, .50)` |
| `--seg-shadow` | `0 1px 3px rgba(45, 40, 32, .08)` | `0 1px 3px rgba(24, 52, 48, .08)` | `0 1px 3px rgba(40, 44, 28, .08)` | `0 1px 3px rgba(50, 38, 42, .08)` | `0 1px 3px rgba(0, 0, 0, .50)` |
| `--focus-rgb` | `63, 90, 118` | `20, 110, 107` | `79, 112, 47` | `163, 69, 107` | `217, 180, 124` |
| `--font` | `-apple-system, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif` | `-apple-system, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif` | `-apple-system, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif` | `-apple-system, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif` | `-apple-system, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif` |
| `--serif` | `"Songti SC", "Noto Serif SC", Georgia, serif` | `"Songti SC", "Noto Serif SC", Georgia, serif` | `"Songti SC", "Noto Serif SC", Georgia, serif` | `"Songti SC", "Noto Serif SC", Georgia, serif` | `"Songti SC", "Noto Serif SC", Georgia, serif` |

## 4 对比度实测（WCAG 2.1，逐对计算）

口径：`--ink-3` 的 3:1 是「非正文」下限（图标、≥18.66px 粗体、短提示）；12px 的 `.muted` 严格按 4.5:1，见 §4.5。`--line`/`--dot` 是装饰性 1px 发丝线与点阵，不承载信息，不做 3:1 强制（WCAG 1.4.11 只约束控件边界/图形符号，且卡片本身有 `--card` 底色分隔）。

纹理叠加用逐通道 sRGB 混合 `mix = fg×α + bg×(1-α)`：浅色主题取最暗颜料（黑）α = .05 压暗纸面，深色主题取强调金 α = .05 提亮纸面——均为最坏情况。

### 4.1 硬指标（八项，全部达标）

| 验收项（阈值） | d | e | f | g | h |
| --- | --- | --- | --- | --- | --- |
| `--ink / --paper` ≥ 4.5:1 | 12.39 ✓ | 12.81 ✓ | 12.97 ✓ | 12.80 ✓ | 15.28 ✓ |
| `--ink-2 / --paper` ≥ 4.5:1 | 5.59 ✓ | 5.68 ✓ | 5.67 ✓ | 6.10 ✓ | 9.38 ✓ |
| `--ink-2 / --card` ≥ 4.5:1 | 6.32 ✓ | 6.43 ✓ | 6.27 ✓ | 6.69 ✓ | 8.14 ✓ |
| `--ink-3 / --paper` ≥ 3.0:1 | 3.65 ✓ | 3.97 ✓ | 3.68 ✓ | 3.89 ✓ | 5.91 ✓ |
| `--accent / --paper` ≥ 3.0:1 | 6.08 ✓ | 5.23 ✓ | 5.03 ✓ | 5.11 ✓ | 9.22 ✓ |
| `--on-ink / --ink` ≥ 4.5:1 | 13.17 ✓ | 13.68 ✓ | 13.70 ✓ | 13.62 ✓ | 15.28 ✓ |
| `--on-accent / --accent` ≥ 4.5:1 | 7.15 ✓ | 6.05 ✓ | 5.69 ✓ | 5.80 ✓ | 9.22 ✓ |
| `--danger / --paper` ≥ 4.5:1 | 5.84 ✓ | 5.54 ✓ | 6.12 ✓ | 6.56 ✓ | 7.47 ✓ |

### 4.2 附加语义文本对（现有组件真实用到的组合）

`--accent-deep/--accent-soft` = `.tag.add`/`.src-badge.web`，`--danger/--danger-soft` = `.tag.del`，`--mod-fg/--mod-bg` = `.tag.mod`，`--warm-deep/--warm-soft` = `.save-banner`，`--warm/--paper` = `.save-status.offline`/`.hour.now .h`，`--blue/--paper` = `.save-status.saving`，`--ink/--chip-bg`/`--press-bg`/`--flash-bg` = 各类按压/闪烁态。

| 附加语义对（阈值 4.5:1） | d | e | f | g | h |
| --- | --- | --- | --- | --- | --- |
| `--ink / --accent-soft` | 11.83 ✓ | 12.03 ✓ | 12.28 ✓ | 11.37 ✓ | 12.15 ✓ |
| `--accent-deep / --accent-soft` | 8.65 ✓ | 7.61 ✓ | 7.58 ✓ | 7.53 ✓ | 7.33 ✓ |
| `--danger / --danger-soft` | 5.32 ✓ | 4.94 ✓ | 5.35 ✓ | 5.74 ✓ | 6.00 ✓ |
| `--warm-deep / --warm-soft` | 6.24 ✓ | 6.02 ✓ | 6.69 ✓ | 6.64 ✓ | 5.89 ✓ |
| `--mod-fg / --mod-bg` | 5.81 ✓ | 5.87 ✓ | 6.03 ✓ | 6.59 ✓ | 7.45 ✓ |
| `--accent / --accent-soft` | 5.80 ✓ | 4.91 ✓ | 4.76 ✓ | 4.54 ✓ | 7.33 ✓ |
| `--ink / --chip-bg` | 11.43 ✓ | 12.23 ✓ | 12.03 ✓ | 11.62 ✓ | 12.13 ✓ |
| `--ink / --press-bg` | 11.02 ✓ | 11.56 ✓ | 11.55 ✓ | 10.93 ✓ | 11.49 ✓ |
| `--ink / --flash-bg` | 11.19 ✓ | 12.03 ✓ | 11.67 ✓ | 11.52 ✓ | 10.76 ✓ |
| `--warm / --paper` | 4.78 ✓ | 4.77 ✓ | 4.65 ✓ | 4.77 ✓ | 7.73 ✓ |
| `--blue / --paper` | 4.75 ✓ | 4.78 ✓ | 4.78 ✓ | 4.79 ✓ | 7.94 ✓ |
| `--on-ink / --ink-hover` | 9.66 ✓ | 10.03 ✓ | 9.84 ✓ | 10.14 ✓ | 12.77 ✓ |
| `--danger / --card` | 6.60 ✓ | 6.27 ✓ | 6.77 ✓ | 7.19 ✓ | 6.49 ✓ |

### 4.3 图案叠加后（最坏情况，仍达标）

| 图案叠加后（最坏 alpha .05） | d | e | f | g | h |
| --- | --- | --- | --- | --- | --- |
| `--ink / 纹理纸` ≥ 4.5:1 | 11.10 ✓ | 11.47 ✓ | 11.63 ✓ | 11.48 ✓ | 14.05 ✓ |
| `--ink-2 / 纹理纸` ≥ 4.5:1 | 5.01 ✓ | 5.09 ✓ | 5.08 ✓ | 5.46 ✓ | 8.62 ✓ |
| `--ink-3 / 纹理纸` ≥ 3.0:1 | 3.27 ✓ | 3.56 ✓ | 3.30 ✓ | 3.49 ✓ | 5.44 ✓ |
| `--accent / 纹理纸` ≥ 3.0:1 | 5.44 ✓ | 4.69 ✓ | 4.51 ✓ | 4.58 ✓ | 8.47 ✓ |
| `--danger / 纹理纸` ≥ 4.5:1 | 5.23 ✓ | 4.96 ✓ | 5.49 ✓ | 5.88 ✓ | 6.87 ✓ |

### 4.4 现有 A/B/C 抽查（仅记录既有偏差，本次不改）

| 抽查项 | A 米纸 | B 霜蓝瓷 | C 夜墨 |
| --- | --- | --- | --- |
| `--ink / --paper` ≥ 4.5:1 | 12.69 ✓ | 13.76 ✓ | 15.05 ✓ |
| `--ink-3 / --paper` ≥ 3.0:1 | 2.42 ✗ 既有偏差 | 3.75 ✓ | 4.55 ✓ |
| `--accent / --paper` ≥ 3.0:1 | 3.16 ✓ | 5.09 ✓ | 8.67 ✓ |
| `--on-accent / --accent` ≥ 4.5:1 | 3.50 ✗ 既有偏差 | 5.73 ✓ | 8.67 ✓ |
| `--warm / --paper` ≥ 4.5:1 | 2.82 ✗ 既有偏差 | 4.18 ✗ 既有偏差 | 8.50 ✓ |
| `--blue / --paper` ≥ 4.5:1 | 3.07 ✗ 既有偏差 | 3.03 ✗ 既有偏差 | 5.49 ✓ |
| `--on-ink-mute / --ink` ≥ 4.5:1 | 8.37 ✓ | 2.54 ✗ 既有偏差 | 1.85 ✗ 既有偏差 |

### 4.5 12px 三级文字（`.muted`）的口径与可选加严

`.muted`（12px）在 `--card` 上取 `--ink-3`，严格 AA 需 4.5:1。现有三套同样未达（A 2.64、B 4.22、C 4.12，均按卡底计），说明这是产品既有取舍；新主题落在 4.07–5.13，比 B/C 更接近达标且保持「三级文字」层次（`--ink` ≈12.4 / `--ink-2` ≈5.6 / `--ink-3` ≈3.7，三档间距均匀）。

若实现阶段要求 `.muted` 也严格达标，把这四处 `--ink-3` 换成（对 `--card` ≥ 4.55:1，层次会略微压向 `--ink-2`）：d `#7b7262`、e `#667875`、f `#6f7859`、g `#856d73`；h 的 `#8a95a3` 已 5.13:1，无需调整。

## 5 纹理实现约束（通用）

**层位**：图案写在主题块内 `html[data-theme='x'] body` 的 `background-image` 多层上。现有 `html, body { background: var(--paper) }` 只设 background-color，主题块选择器更专指且后置，覆盖安全。

不用 `body::before` 固定层的理由：负 z-index 会被 body 自身背景盖住（按 CSS 绘制顺序，负层先于 in-flow 块背景），而 `z-index: 0` 又会盖住正文，必须同时改 `html` 背景 + `body` 透明 + `.app` 层叠，改动面与回归面都大；也不用 `background-attachment: fixed`（iOS Safari 滚动抖动/偶发不绘制）。若后续确需视口锚定，三件套为：`html[data-theme=x]{background:var(--paper)} body{background-color:transparent} body::before{content:'';position:fixed;inset:0;z-index:-1;pointer-events:none;background-image:…}`——本规格不采用。

**不透明度与 alpha**：`--paper`/`--paper-2`/`--card` 均为不透明 HEX（α = 1.0 > 要求的 ≥ .94）；图案各层 α ≤ .05，最坏叠加值见 §4.3。
**层数与成本**：单主题 ≤ 5 层，无 `filter`、无 `feTurbulence`、无动画、无 `will-change`；径向/SVG 层给 `background-size`，线性层用无限重复不加 size。低端机只多一次 body 背景绘制。
**玻璃浮层**：`.m-topbar`/`.tabbar` 用 `--glass`/`--glass-2`（α .92/.94），会自动带出极淡纹理，**无需避让**；若目测发脏，按主题把这两个 alpha 提到 .95（主题内局部调整，不动结构）。
**打印 / 嵌入**：`@media print { html[data-theme] body { background-image: none; } }`；`body.embed` 保留纹理（与 A 的纸感一致）。
**首帧**：`web/index.html` 的内联脚本里主题白名单是 `v === 'b' || v === 'c'`，必须扩到 d–h，否则刷新会先按 A 渲染再跳主题（可见闪一下）。

## 6 落地清单（实现任务执行，本任务不改）

1. `web/src/styles.css`：追加 5 组 `html[data-theme='d'…'h']` 变量块 + §2 的纹理规则 + h 的桌面顶边高光；**不改** `:root`/`b`/`c` 任何取值。
2. `web/src/theme.ts`：`Theme` 加 `'d'|'e'|'f'|'g'|'h'`；`THEMES` 追加 5 项；`THEME_COLORS` 追加 `d:'#f1ece2', e:'#e9f0ee', f:'#f1f2e3', g:'#f9eef0', h:'#12171f'`（= 各主题 `--paper`，决定状态栏配色）。
3. `web/index.html`：首帧脚本白名单扩到 d–h（同 §5 末条）。
4. i18n（7 语言：zh/zhtw/en/ja/ko/es/fr）：新增 `theme.oatlinen`、`theme.watercolor`、`theme.bamboo`、`theme.sakura`、`theme.tweed`；缺键会直接显示裸 key。
5. 设置页色卡：`.theme-swatch .swatch` 现在用 `var(--paper)/var(--accent)/var(--warm)`，五张新卡会全部显示「当前主题」的颜色。需按类名固定 HEX 覆盖（值见 §2 各套色卡渐变）：`.theme-d .swatch { … }` … `.theme-h .swatch { … }`。
6. 不需改：`views/settings.ts`（按 `THEMES` 渲染，class 已含 `theme-${code}`）、`.theme-swatch` 基础规则、部署脚本。
7. 验收：5 套 × 桌面/手机 × 亮/暗环境目测；控制台无资源 404；包体零增长（无图片、无新依赖）；`agenda_*` 数据与已有主题渲染零变化。

## 7 对比度复算方法

WCAG 2.1：每通道 `c/255` → `c ≤ .04045 ? c/12.92 : ((c+.055)/1.055)^2.4`，`L = .2126R + .7152G + .0722B`，对比度 `= (L_亮 + .05) / (L_暗 + .05)`。§4 全部由下式逐对计算（纹理纸先做 sRGB 混合）：

```python
def lum(h):
    c = [int(h[i:i+2], 16) / 255 for i in (1, 3, 5)]
    c = [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in c]
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]

def ratio(a, b):
    lo, hi = sorted((lum(a), lum(b)))
    return (hi + .05) / (lo + .05)

def blend(fg, bg, alpha=.05):            # 纹理纸：先逐通道混合，再代入 ratio()
    f = [int(fg[i:i+2], 16) for i in (1, 3, 5)]
    b = [int(bg[i:i+2], 16) for i in (1, 3, 5)]
    return '#%02x%02x%02x' % tuple(round(x * alpha + y * (1 - alpha)) for x, y in zip(f, b))
```
