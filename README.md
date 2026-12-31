# 一人公司 · OPC 创业模拟器（opc-game）

一个人 + AI 工具开公司的**文字模拟经营 H5 游戏**。每天 3 个时段、6 项资源、随机经营事件（含连锁后续），三关 150 天，走向 3 种结局之一。

> 核心不是「赚钱」，是**精力分配**与**看清自己的坏习惯**：每个选项都有得有失，失败看得懂，压力来自精力而非缺钱，每局必有一次计划外。

**在线试玩**：<https://sandinsnow.github.io/OPC-GAME-H5/>（部署由 CI 自动完成）

## 玩法核心

- **三关 150 天**：认知构建期（40 天）→ MVP 验证期（70 天）→ 扩张期（40 天），每关有主线/支线目标与阶段总结。
- **每天 3 个时段**：上午 / 下午 / 晚间（晚间产出精力成本 ×1.25）；9 类行动卡，精力透支 → 疲劳 → 强制卧床。
- **6 项资源**：现金 · 精力 · 信誉 · 流量 · 知识资产 · 合规；订单按信誉门槛分小 / 中 / 大三档（未达门槛灰显明示差距）。
- **56 条预设事件**：按玩家失衡程度加权（把坏习惯变成内容），支持连锁后续事件；每条带「现实里对应什么」注解。
- **结算因果面板**：当天每一分变化归到具体来源，合计与资源条同账；异常时给出「问题 + 原因 + 建议」分析。
- **挂机经营**：「自动经营 7 天」按周期自动排班 / 接单 / 处理事件并出周报；配置本地 Ollama 模型后，事件分支可由 AI 决策（数值仍由内容表决定，AI 不改平衡）。
- **多档案与统计**：用户档案隔离存档与统计；每局终局落库，统计页看局数 / 结局分布 / 最高收款 / 平均天数。
- **3 种结局**：超级个体 / 小而美老板 / 回到职场（兜底）；破产、健康崩溃提前终止。

## 本地运行

```bash
# Node ≥ 20.19（本地开发用 24）
pnpm install
pnpm dev        # http://localhost:5173
```

可选：设置 → AI 接入 → 配置本机 Ollama（如 `http://localhost:11434` + `qwen2.5:7b`），事件文本与挂机决策走本地模型，数据不出设备。

## 测试与门禁

```bash
pnpm verify     # typecheck + 103 项测试 + 架构/文案/内容三类校验
pnpm sim        # 平衡门禁 G-BAL：12000 局蒙特卡洛（结局分布 / 职业公平 / 精力经济双向门禁）
pnpm build && pnpm budget   # 生产构建 + 首屏包体预算
```

工程纪律由 CI 守住：`core/content/ai` 零 DOM、UI 不算数值、文案进数据表（无硬编码中文）、内容 id 不复用。

## 技术栈

TypeScript 7 · Vite 8 · Preact + @preact/signals（DOM 渲染，无游戏引擎）· 纯静态部署（零后端）· localStorage + IndexedDB 快照存档（checksum + 迁移链，schema v3）。

## 目录

```
SPEC.md          收口总纲（目标 / 规格 / 里程碑 / ADR / 文档索引）
docs/01..12      需求 · 玩法 · 技术 · 契约 · 数值内容 · AI · 计划 · 素材 · 上线 · 决策 · 小游戏 · 实现日志
src/core/        纯 TS 游戏内核（结算 / 事件引擎 / 存档 / 数值 BALANCE），可被 Node 直接跑
src/content/     数据表：56 事件、订单、职业、天赋、技能、工具、关卡、结局、文案
src/ui/          Preact 组件（无数值计算，只吃 ViewModel）
src/ai/          AI Provider（preset / ollama / remote）与输出清洗
scripts/         check-arch · check-copy · content-check · budget · sim（蒙特卡洛）
tests/           Vitest：内核公式 / 事件 / 存档迁移 / 复盘 / UI 冒烟
```

## 部署

推送到 `main` 或打 `v*` 标签 → GitHub Actions 自动 `verify + sim + build` 并发布到 GitHub Pages（`.github/workflows/`）。首次启用需在仓库 Settings → Pages 把 Source 设为 **GitHub Actions**。

## 已知未做项

- 真实 AI 生成事件的连通性测试（本机 Ollama 无可用模型时未实测完整生成链路）。
- 第 3 关暂复用 1~2 关事件池的权重分布，未做专属事件内容。
- 音效未实现（MVP 决策，见 docs/08）。
- 数据埋点（Plausible）未接入——公网部署后接入。
