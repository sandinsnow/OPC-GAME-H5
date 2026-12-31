# 技术设计文档（TDD）· docs/03

| 项 | 值 |
|---|---|
| 版本 | v0.2（引擎结论按 S-ENG 核实结果收口） |
| 变更 | v0.1 按附件推荐选 Phaser 4 → **v0.2 改为 DOM/CSS 渲染，游戏引擎延后到小游戏阶段再选**（依据见 §2，决策见 docs/10 ADR-002） |
| 上游 | docs/01 NFR · docs/02 §8 界面规格 · docs/04 core 契约 |
| 核实日期 | 2026-11-13（版本号来源：npm registry + 官方仓库/文档，逐条标注） |

---

## 1. 技术栈

| 层 | 选型 | 版本（核实） | 理由 |
|---|---|---|---|
| 语言 | TypeScript | **7.0.2**（npm latest，2026-07-08 起为 Go 原生编译器） | 编译比 v6 快 8~12 倍；`strict` 与 `esnext` 已是默认 |
| 构建 | Vite | **8.3.8**（Vite 8 于 2026-03-12 发布，底层 Rolldown + Oxc） | 秒级 HMR，产物小，配置成本近零 |
| UI | **Preact + @preact/signals** | 取 npm latest | 见 §3：JSX 与纯 DOM 心智一致、无编译器魔法、signals 让数值高频小改动只重画局部 |
| 渲染宿主 | 原生 DOM/CSS（**不用游戏引擎**） | — | §2 |
| 状态 | `GameStore` 单例 + signals（不引 Redux） | 自研 ≤ 200 行 | docs/04 §2 |
| 图表 | 内联 SVG（自研 ~200 行） | — | 可访问性与复用性优于 canvas |
| 音频 | WebAudio 封装（`platform/AudioPort`） | — | §6 |
| 持久化 | localStorage（主）+ IndexedDB（兜底） | — | docs/04 §8 |
| 测试 | Vitest（逻辑 + DOM）· Playwright（流程）· axe-core（可访问性）· Lighthouse CI（性能） | 取 latest | §8 |
| 包管理 | pnpm | 与既有项目一致 | — |
| 运行时要求 | Node **20.19+ 或 22.12+**（Vite 8 硬要求） | 官方公告 | CI 与本机器都要核 |
| 托管 | 静态托管（Vercel / Cloudflare Pages） | — | docs/09 |

**刻意不引入的东西**：Redux/Zustand、Tailwind/组件库、任何图表库、任何动画库、任何游戏引擎、任何 SSR/元框架、状态管理类 CSS-in-JS。理由：一人项目里每多一个依赖就多一份「AI 生成代码时的隐性约束」，而这些能力在 DOM/CSS 与标准里已经有了。

---

## 2. 为什么不用 Phaser 4（证据，非偏好）

| # | 事实 | 对本项目的后果 |
|---|---|---|
| 1 | Phaser `Text` 的断行实现按空格 `split(' ')`，无 UAX#14、无 CJK 模式；纯中文整段在 basic 模式下**完全不折行**，advanced 模式仅在超宽时硬削字符；该问题在 v4.1/4.2 未修，官方 issue 长期被关闭为重复 | 事件正文/复盘/需求信全是中文段落 → 必须自研中文断行 + 行盒 + 测量缓存，且要与 `setWordWrapCallback` 长期共斗 |
| 2 | `setText` 每次调用都重绘离屏 canvas 并重新上传 GPU 纹理 | 长文与滚动列表必须拆成多个文本对象或烘焙进 `DynamicTexture`（v4 还需显式 `render()`） |
| 3 | v4 核心**没有任何 UI 工具箱**；无滚动容器；`Phaser.Input.Gesture` 在 v4 不存在；`setInteractive()` 无 `scrollable` 选项 | 200 项列表的惯性滚动、点/拖区分、裁剪遮罩（v4.2 才有 `Stencil`）全部自研 |
| 4 | 中文输入法（IME）在 canvas 内拿不到组合输入事件，只能用 `add.dom()` 挂真实 DOM 元素；而 v4 的 `DOMElement` **无 container 会直接抛错**，需强制 `dom.createContainer` | 昵称输入、Ollama 地址输入必须走 DOM 覆盖层——而 DOM 在小游戏里不存在 |
| 5 | 附件方案的核心卖点是「一套渲染代码迁移小游戏」；但 DOM 覆盖层与「小游戏无 DOM」正面冲突 | 该卖点对本品类**不成立**：省下的迁移成本会以自研 UI 引擎的形式先付掉 |
| 6 | `phaser.min.js` = 1.29 MB raw / **345 KB gzip**（官方 README） | 独占首屏 JS 预算的 86%，素材预算被挤压 |
| 7 | 社区替代 `phaser4-rex-plugins`（4.2.0，2026-07）提供 `BBCodeText` / `ScrollablePanel` | 可作为缓解，但其 v4 移植成熟度**未能核实**；把 §2.1~§2.3 三项核心风险押在单一第三方插件上不成立 |

**结论**：本游戏的主体是「文本 + 面板 + 列表 + 表单 + 回合结算演出」，这是网页最擅长的东西。用 DOM 做，中文换行、滚动惯性、输入法、焦点管理、屏幕阅读器、响应式、文本选中**全部免费**；用 Phaser 做，全部要自研。

**付出与收益**：小游戏阶段的 UI 从「换渲染器」变成「重写 UI 层」（成本模型见 §9，如实写 4~6 周）。接受这笔交易的前提是小游戏本身是数据门禁后的可选目标（docs/01 §0、docs/11 §2）——MVP 的期望成本更低。

**同时被否决的选项**：Cocos Creator（唯一能同时吃下「中文 UI 开箱」和「小游戏一等公民」的方案，但工程由编辑器驱动，与「纯代码 + AI 协作 + git diff 审查 + 单测」的工作流契合度差，H5 首屏引擎包 1~1.5 MB gzip 违反包体预算，且需要把 docs/04 的模块划分按 Scene/Node/Prefab 重排）。**它在小游戏阶段会以正当身份回来**（docs/11 §3），现在不用。

---

## 3. 架构分层与数据流

```
content/ (JSON + 校验) ─┐
ai/ (Provider)         ─┤→ core/ (纯 TS，无 DOM/无引擎) → selectors → ViewModel(纯数据)
                        │                                       ↓
                    app/ (ScreenStack · AppController · Ports 组装)
                                          ↓
                        ui/ (Preact 组件树 + CSS)   platform/ (Storage/Network/Audio/Telemetry 适配器)
```

**单向、只读、无回算**：
1. `ui/` 组件**禁止**做任何数值计算，只渲染 `ViewModel`（docs/04 §10）。所有倍率、阈值、判定在 `core/` 与 `selectors` 里。这条纪律是本项目最重要的一条——它同时解决了「UI 与逻辑双份真相」和「小游戏重写时不用改逻辑」。
2. 交互 → `dispatch(action)` → `GameStore` → 新 state → signals 通知 → 局部重渲染。
3. `platform/*` 是唯一允许触碰 `window / document / localStorage / fetch / AudioContext` 的目录，且都经 `app/` 注入（core 只依赖端口接口）。

`ViewModel` 举例（事件模态）：
```ts
interface EventModalVM { title: string; body: string; bodyLines?: number
  options: { text: string; hint: string; tone: 'neutral'|'risky'|'safe' }[]
  sourceBadge?: 'ai' | 'preset'; annotation?: { text: string; collapsed: boolean } }
```
`body` 里不含任何换行标记——**换行交给浏览器**（这是 §2 的正面收益）。

---

## 4. 界面层实现规范

MVP 只有 6 个屏幕（docs/02 §8.1 的场景概念在 DOM 下即路由/屏幕栈）：
`boot · menu · roleCreate · game · stageSettle · ending` ＋ 模态层 `event · shopDrawer · teamDrawer · skillDrawer · logDrawer · settings`。

| 能力 | 实现 | 关键规格 |
|---|---|---|
| 长文本 | 原生 `<p>` + CSS | `line-break: strict`、`text-wrap: pretty`、`word-break: normal`、行高 1.6、正文 15px；禁止 `white-space: pre-wrap` 当排版用 |
| 滚动 | 原生 `overflow-y: auto` + `overscroll-behavior: contain` | 主内容区；日志 >200 行时上虚拟列表（自研 ≤ 100 行） |
| 输入 | 真实 `<input>` / `<textarea>` | `enterkeyhint="done"`、`inputmode`、`maxlength=12`；IME 组合输入不提交（`compositionstart/end`） |
| 模态 | `role="dialog"` + `aria-modal` + 焦点陷阱 + Esc | 事件模态**禁用滚动穿透**；关闭后焦点归位触发元素 |
| 动效 | CSS transition/keyframes + Web Animations API | 飘字用 `translate` + `opacity`（不碰 `top/left`）；`prefers-reduced-motion: reduce` 时全部退化为淡入；主动画时长 ≤ 240 ms，结算总时长 ≤ 1.5 s（docs/01 FR-303） |
| 图表 | 内联 SVG，`<title>`/`<desc>` + `aria-hidden` 装饰 | 折线/柱/堆叠面积三类，数据驱动（docs/01 FR-804，P2 实装） |
| 音频 | `platform/AudioPort`（WebAudio） | 首次用户手势解锁；格式给 `['.ogg', '.mp3']`；iOS 不用 `StereoPannerNode`（iOS Safari 不支持 `pan`，会静音） |
| 视口 | `100dvh`（不用 `100vh`）+ `env(safe-area-inset-bottom)` | 桌面 `max-width: 520px` 居中；断点 360/390/430/768/1280 |
| 可访问性 | 语义元素 + `aria-live="polite"` 报数值变化 | 资源语义 = 图标 + 文字 + 颜色（三者不可只靠颜色，NFR-A11Y-1）；对比度脚本核 |

设计 token 直接实现 docs/02 §8.3 的 CSS 变量表；`--res-cash` 等 6 个资源色与 `data-res` 属性绑定，主题（浅色/深色）只换 `:root` 变量。

---

## 5. 目录结构

```
opc-game/
├── index.html  vite.config.ts  tsconfig.json  package.json  .env.development  .env.production
├── docs/                       # 本套文档 + docs/spikes/ + docs/balance/
├── public/                     # 不经过构建：favicon、robots.txt
├── scripts/                    # check-arch.ts check-copy.ts budget.ts sim.ts content-check.ts
└── src/
    ├── main.ts                 # 组装：store + ports + <App/>
    ├── app/                    # AppController · ScreenStack · ports 定义与注入 · 生命周期
    ├── core/                   # ★ 纯 TS，无 DOM/无框架（docs/04）
    │   ├── types.ts GameState.ts SimEngine.ts formulas.ts ModSet.ts
    │   ├── EventEngine.ts TaskEngine.ts GoalEngine.ts EndingEngine.ts
    │   ├── SaveSystem.ts AIService.ts Telemetry.ts（接口）Rng.ts Clock.ts
    ├── ai/                     # providers/preset.ts ollama.ts remote.ts · prompts.ts cache.ts fallback.ts
    ├── content/                # schema.ts events/ orders/ tools/ skills/ staff/ talents/ endings/ stages/ texts.ts
    ├── selectors/              # state → ViewModel（唯一允许「派生」的地方）
    ├── ui/                     # components/ screens/ modals/ charts/ styles/ hooks/
    ├── platform/               # storage.ts(web) network.ts audio.ts telemetry.ts share.ts
    └── styles/                 # tokens.css base.css layout.css motion.css
```
`check-arch` 规则：`core/` 与 `content/` 不得 import `ui/ platform/ app/`，不得出现 `document|window|localStorage|fetch|phaser|preact`；`ui/` 不得 import 后直接读 `GameState` 的裸字段做运算（必须走 `selectors/`）；面向用户的中文字面量只允许出现在 `content/texts.ts`。

---

## 6. 工程配置要点

**Vite 8**（Rolldown 内核，配置键有迁移）
- `build.rollupOptions` 与 `optimizeDeps.esbuildOptions` 已统一为 **`rolldownOptions`**；网上大量旧示例会写错，遇到「选项被忽略」告警先查这里。
- 生产 `base` 用相对路径或固定域名，与 docs/09 的托管域一致。
- 分包：`screens/*` 动态 `import()`；`content/events/*` 按关卡分块，第 2 关事件在第 1 关结束前预热。

**TypeScript 7**（原生编译器，破坏性变更集中在配置）
```jsonc
// tsconfig.json 关键项（TS7 下 6.0 时代的旧写法会硬错误）
{ "compilerOptions": {
    "target": "esnext", "module": "esnext", "moduleResolution": "bundler",
    "jsx": "react-jsx", "jsxImportSource": "preact",
    "strict": true, "verbatimModuleSyntax": true, "noUncheckedIndexedAccess": true,
    "types": ["vite/client"],         // TS7 取消了 types 的自动包含，需显式列出
    "rootDir": "."                     // TS7 默认 ./，tsconfig 不在源码根时须显式写
  } }
```
必须知道的 5 条：`baseUrl` 已移除（`paths` 相对项目根）；`module: amd/umd/systemjs/none` 已移除；`moduleResolution: node/node10/classic` 已移除；`esModuleInterop`/`allowSyntheticDefaultImports` 不可设为 `false`；`downlevelIteration` 已移除。
**不做**：任何依赖 TS 程序化 API 的工具（`vue-tsc`、`svelte-check` 一类）——TS 7.0 **不提供稳定 API**（官方预计 7.1 引入），这也是选 Preact 而非 Svelte/Vue 的实际工程理由之一。若某工具必须 TS6，可并存 `@typescript/typescript6`（别名 `tsc6`），但本项目目前无此需求。

**构建脚本**
```
dev      vite
typecheck tsc --noEmit          // Vite 不做类型检查，必须自己跑
build     tsc --noEmit && vite build && pnpm budget
test      vitest run
sim       tsx scripts/sim.ts    // 蒙特卡洛，docs/02 §9
lint      eslint . && pnpm check:arch && pnpm check:copy && pnpm content:check
budget    tsx scripts/budget.ts // 产物体积超预算即红
```

---

## 7. 性能与包体预算

| 项 | 预算（gzip） | 度量 |
|---|---|---|
| 首屏 JS | **≤ 120 KB**（Preact+signals ~10 · app+ui ~55 · core ~25 · 首块 content ~25） | `budget.ts` 读产物，超限 CI 红 |
| 首屏 CSS | ≤ 20 KB | 同上 |
| 首屏图片 | ≤ 60 KB（1 张背景） | 其余按关卡懒加载 |
| **首屏总传输** | **≤ 200 KB** | docs/01 NFR-PERF-1 的 400 KB 上限保留为红线，本表为目标值。**实测 92.5 KB**（2026-11-27：入口 HTML + JS + CSS + 首屏 SVG 背景；第二关背景按需请求，OG 图不进首屏包；其中 CSS 3.3 KB） |
| TTI（4G / throttled） | ≤ 1.5 s | Lighthouse CI |
| 帧表现 | 滚动不掉出合成线程；动画只用 `transform/opacity` | Performance 录制 |
| 回合结算 | 纯逻辑 ≤ 8 ms（1000 次均值） | `vitest bench` |
| 长局内存 | 200 回合增长 ≤ 20% | Playwright + `performance.memory` |
| 事件文案 | 单条 ≤ 120 字（长度即性能，也是可读性） | `content:check` |

DOM 路线额外白送两项：文本渲染走浏览器排版引擎（无需纹理上传），滚动走合成线程（无需自研惯性）。

---

## 8. 测试策略

| 层 | 工具 | 覆盖 |
|---|---|---|
| 纯逻辑 | Vitest（node 环境，无需 jsdom） | formulas 100%；SimEngine 快照与重放确定性；EventEngine 分布；SaveSystem 迁移（docs/04 §12） |
| 平衡 | `scripts/sim.ts` | 4 职业 × 3 策略 × 1000 局，门禁 G-BAL |
| 组件 | Vitest + Testing Library（jsdom） | ViewModel → DOM 的关键断言（禁用颜色传达信息、按钮可用性） |
| 流程 | Playwright | 「新开局 → 第 1 天 → 事件 → 结算 → 存档 → 刷新续玩 → 第 75 日结局」全链路；离线模式跑通（docs/06 §9） |
| 可访问性 | axe-core + Lighthouse a11y | 无 serious/critical 违规 |
| 真机 | 2 iOS + 2 Android 冒烟 | 键盘顶起、安全区、`dvh`、长文本换行 |

---

## 9. 移植纪律：把小游戏成本限制在 UI 层

选了 DOM，就要用纪律换回「UI 可整体替换」这件事。以下 6 条是**硬约束**，`check-arch` 与 code review 负责守住：

| # | 纪律 | 违反后果 |
|---|---|---|
| P1 | `core/ content/ ai/` 零 DOM/零框架/零 CSS 引用 | 小游戏时逻辑要跟着 UI 一起重写 |
| P2 | 渲染只经 `ViewPort` 与 `ViewModel`，组件不读裸 state 算数 | 数值真相分裂，两端不一致 |
| P3 | 平台能力一律走 `platform/` 端口（Storage/Network/Audio/Telemetry/Share） | 小游戏要满工程找 `window` |
| P4 | 所有面向用户文本进 `content/texts.ts` 与数据表 | 双语与小游戏文案适配都要改代码 |
| P5 | 所有数值进 `BALANCE` 与内容表（docs/05 §10） | 平衡不可回归、不可平台差异化调参 |
| P6 | 事件/订单/结局等标识符稳定，不复用 id | 存档与埋点跨版本错乱 |

**小游戏成本的真实估算**（docs/11 展开）：UI 层重写约占总工作量 35~40%（屏幕、模态、样式、动效、输入），core/content/ai 复用约 50%，平台端口适配约 10%。以「阶段三结束」为基线，小游戏适配 = **4~6 周**，而不是附件暗示的「几周换个渲染层」。把这个数字如实写在这里，是为了让 G-MG 门禁的判断建立在选择成本真实的预期上。
