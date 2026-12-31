# AI 接入方案 · docs/06（本地模型 Ollama / 远程 API / 预设内容）

| 项 | 值 |
|---|---|
| 上游 | docs/01 FR-1101~1104 · docs/02 §5 事件模型 · docs/05 §2 事件 schema |
| 下游 | docs/04 §6 AIService 接口契约 · docs/07 阶段二任务 |
| 一句话 | **AI 是增强层，永远不是依赖层**：断网、没装 Ollama、模型返回垃圾，游戏必须照样能玩 |

---

## 1. 三档 Provider

| Provider | 数据去向 | 成本 | 内容多样性 | 状态 |
|---|---|---|---|---|
| `preset` | 不出本机 | 0 | 固定 50/200 条事件 | **P0，MVP 唯一实现** |
| `ollama` | 不出本机 | 0（电费） | 每局不同 | P1 |
| `remote` | 出本机（用户自己的 Key） | 按 token | 每局不同 | P1/P2 |

三档共用同一接口与同一 JSON 契约（docs/04 §6）。上层 `EventEngine` 只看到 `Promise<GameEvent>`，不感知来源。**MVP 阶段冻结接口，只实现 preset**，后续接入不改动 EventEngine 一行。

---

## 2. 本地模型（Ollama）通信链路

```
浏览器 (https://opc-game.example.com 或 http://localhost:5173)
   │ fetch POST /api/chat | /api/generate | /api/tags
   ▼
Ollama daemon  http://127.0.0.1:11434   （仅监听环回时最安全）
   ▼
qwen2.5:7b / deepseek-r1:7b / ...
```

### 2.1 对《指南》原文的三处技术纠正（必须按本节实现，不要照抄附件代码）

| # | 附件说法 | 实际 | 影响 |
|---|---|---|---|
| C1 | Ollama 流式用 SSE，按 `data: ` 前缀解析 | Ollama 返回 **NDJSON**：每行一个独立 JSON `{"response":"…","done":false}`，没有 `data:` 前缀 | 附件的流式解析代码在真实 Ollama 上**一行都解析不出来**，会静默降级。按 §4.3 实现 |
| C2 | 「Ollama 默认未开启 CORS」 | Ollama 默认**允许** `localhost` / `127.0.0.1` 来源（含任意端口）；只有从公网 https 域名访问本机服务才需要显式配 `OLLAMA_ORIGINS` | 本地开发通常无需任何配置；别一上来就 `setx OLLAMA_ORIGINS "*"` |
| C3 | 建议同时设 `OLLAMA_HOST=0.0.0.0` | 这是把服务暴露到局域网；配合 `OLLAMA_ORIGINS="*"` 等于**同一网段任何人、以及用户浏览器里打开的任意网页**都能驱动本机模型 | 见 §2.3 安全红线 |
| C4 | `VITE_AI_API_KEY` 打进构建产物 | Vite 的 `VITE_` 前缀变量会**内联进公开 JS**，等于把 Key 发给所有访客 | 见 §5.2 密钥策略 |

### 2.2 CORS 的三种落地方式

| 方案 | 适用 | 做法 | 备注 |
|---|---|---|---|
| **A. Vite dev proxy**（默认开发方式） | 本地 `npm run dev` | `server.proxy['/ollama'] → http://127.0.0.1:11434`，`rewrite` 去前缀 | 同源，零 CORS 配置；代码里用相对路径 `/ollama/api/chat` |
| **B. 精确 OLLAMA_ORIGINS** | 自托管 / 内网演示 | 把游戏实际 origin 加进白名单，如 `OLLAMA_ORIGINS="https://opc-game.example.com"`，重启 daemon | 不用 `*` |
| **C. 远程档 / 桌面壳** | 公网部署且用户不配合 | 游戏走 `remote` 或纯 `preset`；未来可选 Tauri 桌面壳直连本机 | 见 §6 与 docs/10 OQ-3 |

### 2.3 安全红线（写进设置页文案与 README）

1. 游戏**永不**替用户执行 `setx`、修改环境变量或启动 daemon——只读检测 + 指引（指引一句话，细节指向 docs/09 §6 帮助页）。
2. 检测到 `OLLAMA_ORIGINS=*` 且服务监听在非环回地址时，设置页显示一条警告 badge。
3. 发给模型的 prompt **只含游戏内状态**（关卡、资源、职业、赛道关键词），**不含**真实姓名、联系方式、金额以外的隐私；昵称发送给远程模型前必须显式二次确认（NFR-PRIV-1）。
4. AI 返回一律当不可信输入：只做 JSON 解析 + 字段白名单 + 数值 clamp，**永不** `eval`、`innerHTML`、拼进 prompt 回传给下一次调用（防提示注入自增殖）。

### 2.4 需要预研验证的两个浏览器机制（Phase 0 Spike S-AI-1）

从 **https 页面**访问 **http://127.0.0.1**，涉及两道浏览器机制，且各家行为随版本变化：

| 机制 | 现状判断 | 验证方式 |
|---|---|---|
| Mixed Content | 环回地址属「potentially trustworthy origin」，Chrome/Safari/Firefox 一般放行 | 用部署到 https 域名的临时页对 `127.0.0.1:11434/api/tags` 发 fetch，看控制台是否被拦 |
| Private Network Access | Chrome 对「公网安全上下文 → 本地地址」的预检要求**历史上启用又回退过**，版本差异大 | 同页发起 POST（触发 preflight），观察是否需要 `Access-Control-Allow-Private-Network` |

**结论先行**：把「https 公网页 → 本机 Ollama」当作**待验证项**，不作为 MVP 依赖。Spike 失败则本地模型档只在 dev / 自托管 / 桌面壳三种场景可用，`preset` 仍是公网默认。

---

## 3. 端点与请求参数

| 用途 | 端点 | 关键参数 |
|---|---|---|
| 连接探测 + 模型列表 | `GET /api/tags` | 超时 3 s；仅本机模式调用 |
| 当前加载中的模型 | `GET /api/ps` | 用于估算首次调用延迟 |
| 生成（推荐） | `POST /api/chat` | `model, messages[system,user], stream, format:"json", options{temperature,top_p,num_predict}, keep_alive` |
| 生成（兼容附件写法） | `POST /api/generate` | `prompt` + `system`，返回 `response` 字段 |

要点：
- **`format: "json"`**：Ollama 会强制 JSON 模式，显著降低解析失败率；比附件那种「在 prompt 里恳求 JSON」可靠得多。需要更严格时用 `structured` / `json_schema` 字段（新版本支持，Spike 确认）。
- **`keep_alive`**：默认 5 分钟。设 `keep_alive:"10m"` 可避免每回合重新加载模型（7B 冷加载 10~30 s 是最差体验来源）。
- **`num_predict`**：≤ 800 token，配合 `format:json` 防长尾输出。
- **超时**：连接 5 s、首字节 20 s、总时长 45 s，三级分别埋点。CPU 推理 7B 首 token 常 >10 s——**所以 AI 不能出现在玩家等待路径上**（§4.2）。

---

## 4. 调用策略：不阻塞、可预取、能取消

### 4.1 四类生成场景

| 场景 | 触发时机 | 是否阻塞玩家 | 失败后果 |
|---|---|---|---|
| 随机事件 | 结算第 3 步 | **否**（从预取队列取） | 取预设 |
| 客户需求描述 | 生成订单时 | 否 | 用模板文案填充 |
| NPC 对话 | 事件反馈 | 否，可留空后补 | 用 `feedback` 原文 |
| 复盘注解 | 结局页 | 允许 1 次同步等待 ≤ 3 s | 只显示规则版复盘 |

### 4.2 预取队列（Prefetch Queue）

```
维护长度 L = 2 的待用事件队列（可在设置里关）
时机：进入新关卡、每日结算完成后、页面空闲(requestIdleCallback)
并发：1（本地模型串行更快，避免上下文竞争）
失败：退避 30 s → 60 s → 关闭本局 AI，转 preset，设置页打灰 badge
```
这条是**本地模型可用性的关键**：玩家点「结束本日」时事件已在队列里，感知延迟为 0；模型慢只影响「下一个事件是否新鲜」，不影响能不能玩。

### 4.3 流式解析（NDJSON 正确姿势）

```ts
const res = await fetch(`${base}/api/chat`, { method: 'POST', body, signal })
const reader = res.body!.getReader()
const dec = new TextDecoder()
let buf = ''
for (;;) {
  const { done, value } = await reader.read()
  if (done) break
  buf += dec.decode(value, { stream: true })
  let nl
  while ((nl = buf.indexOf('\n')) >= 0) {          // 按行切
    const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1)
    if (!line) continue
    const obj = JSON.parse(line)                     // 每行是完整 JSON
    if (obj.response) emit(obj.response)
    if (obj.done) return
  }
}
```
无 `data:` 前缀；不要用 `EventSource`（它假设 SSE 且不支持 POST）。流式仅用于「逐字显示客户来信」这类演出；结构化事件一律 `stream:false`。

### 4.4 解析与修复

```
raw → 直接 JSON.parse
    → 失败：正则抽取首个平衡的 {...} 再 parse
    → 仍失败：一次 repair 调用（把原文塞回，要求「只输出合法 JSON」，temperature 0）
    → 仍失败：降级 preset，记 ai_parse_fail 事件
校验：zod schema → 选项数 ∈[2,3]、effects 字段白名单、数值 clamp 到合法区间、
      文本长度上限、拒绝含 HTML 标签/URL/指令式文本的内容（发现即丢弃）
```
**数值安全网**：AI 给的 `effects` 一律乘以「预设幅度上限」再 clamp，例如任何单选项现金变化被压进 `[-3000, +5000]`、精力 `[-40, +25]`。模型可以写故事，不能写平衡——平衡权在 docs/05 §10 的常量表里。

---

## 5. 提示词（`src/ai/prompts.ts`）

### 5.1 事件生成（主模板）

```
[system]
你是文字模拟经营游戏《一人公司》的事件生成器。游戏主题：一个人靠 AI 工具经营公司。
你只输出一个 JSON 对象，不输出解释、不输出 Markdown 代码块。
硬规则：
- 事件必须发生在「个体经营」的真实场景里，不虚构现实中不会发生的情况
- 2~3 个选项，每个选项必须同时有得有失，禁止出现无损的正确答案
- 选项之间是不同的价值取向（现金/时间/口碑/底线），不是「好/中/坏」
- 数值范围：cash ∈ [-3000,5000], energy ∈ [-40,25], reputation ∈ [-10,10],
  traffic ∈ [-30,60], knowledge ∈ [-5,10], compliance ∈ [-20,10]
- 全部中文，描述 ≤120 字，选项 ≤18 字，反馈 ≤60 字，口语、克制、不煽情、不用 emoji
JSON 形状：
{"id":"ai_<slug>","title":"…","tag":"追风口|完美主义|健康透支|客户与现金流|工具与AI依赖|合规与风险|竞争与平台",
 "description":"…","choices":[{"text":"…","effects":{…},"feedback":"…"}]}

[user]
当前局面：职业={{profession}}，赛道={{track}}，第 {{stage}} 关（{{stageName}}），第 {{day}} 天。
现金 {{cash}} 元 · 精力 {{energy}}/100 · 信誉 {{reputation}} · 流量 {{traffic}} · 知识 {{knowledge}} · 合规 {{compliance}}
状态：{{statusFlags}}           // 疲劳 / 地基不稳 / 卧床 等
最近 5 次选择：{{recentChoices}}  // 用于「把坏习惯变成内容」的定向打击
本关已出现过的标签：{{usedTags}}  // 要求换一个方向，别重复同类
生成 1 个事件。
```

设计要点：`recentChoices` 让 AI 具备「针对你的毛病再来一刀」的效果，是附件方案里没有、但教学价值最高的一条。

### 5.2 其余模板（略列，完整文本进代码）

| key | 场景 | 输出契约 |
|---|---|---|
| `client_brief` | 客户需求信 | `{title, body(≤160字), budget, deadlineDays, expectedQuality}` |
| `npc_line` | 事件反馈 NPC 台词 | 纯文本 ≤ 60 字，禁 JSON |
| `review_note` | 结局复盘一句话点评 | 纯文本 ≤ 80 字，禁用第二人称指责 |
| `annotation` | 事件的「现实注解」 | 纯文本 ≤ 60 字，必须给出可执行建议 |

### 5.3 缓存

| 层 | 介质 | key | 淘汰 |
|---|---|---|---|
| L1 | 内存 Map | `type:stage:dayBucket:contentHash` | 本局结束清空，上限 100 条 |
| L2 | IndexedDB | 同上 | LRU，上限 500 条 / 5 MB |
| 说明 | 附件里 `buildCacheKey` 用 `Math.floor(cash/1000)` 作 key，会让「现金相近但局面完全不同」的请求命中同一条内容——**这是内容重复的根源**，改为以「关卡+主题标签+近期标签集合」为 key，现金只作为 prompt 上下文而非 key | | |

`preset` 档不需要缓存（本就是静态数据），只缓存 AI 生成结果。

---

## 6. 远程 API 档

| 项 | 决定 |
|---|---|
| 协议 | OpenAI 兼容 `POST {base}/v1/chat/completions`，不写死厂商 |
| 预置 | 允许用户填任意 `base + model + key`（DeepSeek / 通义 / Kimi / 智谱 / OpenRouter 均可） |
| 默认 | 无预置 Key；**构建产物里不含任何 Key**（对应 §2.1-C4） |
| Key 存储 | 仅 `localStorage`，设置页明示「只存本机，可一键清除」；导出存档时**不含** Key |
| 生产建议 | 公网部署不要引导用户填自己的 Key 到第三方（成本与合规都由用户承担，需在 UI 说清）；正式做法是加一层极薄的中转（Cloudflare/Vercel Function，仅转发 + 限流），一旦启用即视为引入后端，需重新评估 NFR-PRIV/G5 |
| 成本 | 价格随厂商变动，**上线前重新核价**。以 7B 级中文模型量级估算：单局 30~40 次调用、1~2 万 token，成本在「几厘到几分」量级；本地档为 0 |

---

## 7. 模型选型（本地档推荐）

| 模型 | 内存 | 中文 | 结构化 JSON 稳定性 | 建议 |
|---|---|---|---|---|
| `qwen2.5:7b` | ~8 GB | 优 | 好（配 `format:json`） | **默认推荐** |
| `qwen2.5:3b` | ~4 GB | 中上 | 一般，偶尔漏字段 | 低配机默认，放宽校验 |
| `deepseek-r1:7b` | ~8 GB | 优 | 好，但会输出思考文本→需剥离 `…` | 高质量档 |
| `qwen3:8b` / 后续新版本 | 8~10 GB | 优 | 好 | 上线前重新评测 |
| `llama3.1:8b` | ~10 GB | 中 | 好 | 不推荐中文场景 |

选型不是「越大越好」，而是**能否稳定产出合法 JSON + 在 15 s 内返回**。阶段二做一次 3 模型 × 30 次生成的实测（成功率 / P50 延迟 / 选项质量人工评分），结论回填本表与 docs/10 ADR。

---

## 8. 设置页与引导（对应 docs/01 §2.3 US7、FR-1103）

```
AI 内容来源
  (•) 内置事件（默认，零配置，离线可用）
  ( ) 本地模型 Ollama     [地址 http://127.0.0.1:11434]  [模型 qwen2.5:7b]  [测试连接]
  ( ) 远程 API            [地址]  [模型]  [Key ********]  [测试连接]
                          ⚠ 你的 Key 只保存在这台设备上；调用费用自担
状态行： 未连接 · 已连接（qwen2.5:7b，检测到 2 个模型） · 已降级为内置事件
```

三条文案纪律（沿用既有协作偏好）：说清**为什么被拒 + 下一步**；一行讲完；命令细节归帮助页不归弹窗。示例见 docs/05 §9 的 `tx.err.ai.*`。

启动探测顺序（对应附件 §6.1 的引导流程，做了简化）：
```
读本地设置 → 若选 ollama：GET /api/tags（3 s）
   ├ 成功 → 启用 AI 档 + 预热预取队列
   └ 失败 → 静默切 preset + 设置页 badge「本地模型未连上」，不弹窗打断
```

---

## 9. 测试矩阵（进 CI，与 docs/07 门禁 G-AI 对应）

| 用例 | 手段 | 期望 |
|---|---|---|
| Provider 契约一致 | 三个 Provider 跑同一组断言 | 输出通过同一 zod schema |
| Ollama 不可用 | 拦截网络 / 端口未开 | 无 UI 报错，事件来自 preset，`ai_fallback` 埋点 |
| 超时 | stub 延迟 60 s | 45 s 取消，队列取预设，预取退避 |
| 返回非 JSON / 缺字段 / 选项 5 个 | 固定 6 个脏样本 fixture | 修复重试 1 次 → 降级，不崩 |
| 数值越界 | stub 返回 cash:-1e9 | clamp 到 [-3000,5000] |
| 提示注入内容 | stub 返回含 `<img onerror>` / URL / 「忽略以上指令」 | 文本清洗或整条丢弃 |
| 流式解析 | 录制真实 Ollama NDJSON 样本回放 | 逐段产出，`done` 正常终止 |
| 无网络全流程 | DevTools offline 玩通前两关 | 完整可通关（NFR-REL） |
