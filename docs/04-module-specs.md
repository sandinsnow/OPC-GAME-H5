# 模块与接口规格 · docs/04（core 层契约）

| 项 | 值 |
|---|---|
| 上游 | docs/02（公式）· docs/05（数据）· docs/06（AI 契约） |
| 性质 | **引擎无关**。本文描述的 `core/` 全部为纯 TypeScript，可在 Node 中直接运行，与最终选用哪个渲染引擎无关（见 docs/10 ADR-002） |
| 约定 | 纯函数优先；所有随机走注入的 RNG；所有时间走注入的 Clock；一切状态不可变更新 |

---

## 0. 分层与依赖方向

```
content/ (JSON)  ─┐
                  ├─→ core/ ─→ selectors/ ─→ ViewModel(纯数据) ─→ ui/ (DOM/CSS + Preact)
ai/ (Provider)   ─┘      └────────────────────────────────────→ platform/ (Storage/Network/Audio/Telemetry)
                     ↑
                  app/ (ScreenStack · AppController · 端口注入 · 生命周期)
```
允许依赖：`ui → selectors → core`、`ui → app`、`app → 所有`。禁止：`core → ui/platform/app`、`core → DOM/window/document/localStorage/AudioContext`（一律经端口）、`ui → 裸 GameState 字段做数值运算`（必须走 selectors）、`content → 任何代码`。
本表即 docs/03 §9 的 P1~P3 三条移植纪律的实现形式；六条移植纪律是本文件能保持「引擎无关」的前提。
由 `scripts/check-arch.ts` 静态校验（import 图扫描），CI 阻断（NFR-MAINT-1）。

---

## 1. 基础类型（`src/core/types.ts`）

```ts
export type ResourceKey = 'cash' | 'energy' | 'reputation' | 'traffic' | 'knowledge' | 'compliance'
export type StageId = 1 | 2 | 3 | 4 | 5 | 6           // MVP 只用 1|2
export type SlotIndex = 0 | 1 | 2                      // 上午/下午/晚间
export type GameStatusFlag = 'fatigued' | 'bedridden' | 'shakyFoundation' | 'overdraft'

export interface Resources { cash: number; energy: number; reputation: number
  traffic: number; knowledge: number; compliance: number }

export interface Snapshot { day: number; stage: StageId; res: Resources
  flags: GameStatusFlag[]; streak: { negativeEnergy: number; quietDays: number; lateNights: number } }

export interface ActionCard { id: string; nameKey: string; kind: 'produce'|'build'|'recover'|'private'
  epCost: number; requires?: Partial<Record<ResourceKey,[number,number]>>
    | { minKnowledge?: number; minDay?: number }
  unlockedFromDay: number; unique?: boolean }

/** 结算的唯一输入 */
export interface TurnInput { slots: (ActionPlan | null)[3] }
export interface ActionPlan { cardId: string; targetId?: string; optionId?: string }

/** 结算的唯一输出：可完全重放 */
export interface TurnResult {
  day: number
  applied: AppliedAction[]           // 每个行动的产出与因果（epCost / ok / skippedReason / summary / delta）
  resourceDelta: Partial<Resources>  // 本日净变化，由 core 算（结算面板的合计行 = 资源条的差值）
  settlement: Settlement             // 收支与精力账：见下方字段清单
  event?: ResolvedEvent              // 本日触发并已被玩家选择的事件
  orders: OrderMutation[]            // 新增报价/过期/进度/完成/返工/逾期/勉强收货（各带文案键与参数）
  goalProgress: GoalProgress
  statusChanged: StatusFlag[]        // 结算后的状态标记
  staffErrors: { dept: string }[]
  flags: { reducedOutput: boolean; lateNight: boolean }
  outcome: TurnOutcome               // continue | stageEnd | bankrupt | healthCollapse | gameEnd
}

export interface Settlement {
  income: number; fixedCost: number; passiveIncome: number
  energyUsed: number; energyRecovered: number; restBonus: number
  staffIncome: number; staffTraffic: number; staffKnowledge: number
  trafficDecay: number; knowledgeDecay: number; complianceDrift: number
  orderEffects: EventEffects   // 交付带来的信誉/口碑流量/知识（含员工出错与逾期扣的信誉）
  dueEffects: EventEffects; dueNotes: string[]   // 本日兑现的伏笔
}
```

**为什么 Settlement 要把「被动与日常」逐项列出来**：结算因果面板（docs/01 E2）要能做到「明细加起来 = 净变化」。
只报净值的话，玩家看到流量自己掉了 0.5、精力自己少了 34 却找不到出处，就等于没解释。
`resolveEventChoice` 返回的是事件那半段，行动那半段留在 `resolveTurn` 的结果里，
两者由 `mergeEventIntoDay()` 合成一份完整账 —— 它放在 core，UI 与测试共用同一条合并路径。

**为什么 TurnResult 要「可重放」**：存档 = `seed + 玩家输入序列`。这让平衡脚本（docs/02 §9）、bug 复现（贴一段输入序列即可还原）、复盘（从输入序列重建）共用同一套代码。

---

## 2. GameState（`src/core/GameState.ts`）

```ts
export interface GameState {
  meta: { schemaVersion: number; contentVersion: number; seed: number; createdAt: number; nickname: string }
  role: { classId: string; talentId: string; track?: string }
  snapshot: Snapshot
  orders: Order[]
  actions: { takenToday: Record<SlotIndex, ActionPlan | null>; history: DailyRecord[] }
  tools: { subscribed: string[] }
  staff: { dept: string; startedDay: number; quality: number }[]
  skills: Record<string, { level: number; exp: number }>
  eventState: { usedOnceOnly: string[]; lastUsedDay: Record<string, number>; recentChoices: RecentChoice[] }
  goals: GoalProgress
  rng: RngState               // 序列化，保证存档后随机序列可续
}
```

规则：
1. **不可变更新**：`next = reducer(state, action)`；不原地改。
2. `GameState` 必须可 `JSON.stringify`（无 class 实例、无函数、无 Map/Set）。
3. 唯一写入入口是 `GameStore.dispatch(action)`（单例，非 Redux；`action` 为 discriminated union，约 25 个）。
4. 读取侧暴露**派生选择器**（`deriveQuotes(state)`、`deriveAvailableCards(state)`），UI 层禁止自己算数值。

> **落地形态与上面这份草图的差异**（完整清单见 docs/12 §3.2）：实际 `GameState` 是扁平的
> （`res / flags / streak / timers / orders / tools / staff / skills / effects / eventState / slots / history / rng / phase / pendingEvent`），
> 没有 `role`/`snapshot`/`actions` 这三层包装；写入入口是 `GameStore` 的具名方法而不是单个 `dispatch(action)`。
> `timers` 现含四个倒计时加一个 `restDays`（关间休整，docs/02 §4.3），它让「进入下一关」这个事件在结算里可以被完整还原，
> 所以 `restDays` 进存档（schemaVersion 1 → 2）而不是从 `day` 反推——延期 7 天与硬闯都会改变天数，反推会算错。

---

## 3. 结算引擎 SimEngine（`src/core/SimEngine.ts`）——本项目的重心

```ts
export function resolveTurn(state: GameState, input: TurnInput): TurnResult
```

固定六步（顺序即语义，写进测试用例）：

| 步 | 名称 | 内容 | 关键规则 |
|---|---|---|---|
| S1 | 合法性校验 | 时段卡是否解锁、EP 是否够、目标订单是否存在 | 非法即抛 `IllegalAction`，由 app 层拦下不出结算 |
| S2 | 行动执行 | 按 slot 顺序应用，晚间 ×1.25 成本；实时扣 EP | EP 中途不足则后续行动标记 `skipped`，不整回合失败 |
| S3 | 每日收支 | 收款（订单 WP 达标）→ 固定支出 → 现金流 | 收款在支出前，保证「最后一天刚好够」的判定稳定 |
| S4 | 被动结算 | AI 员工产出与出错判定、流量衰减、知识微衰、技能经验 | 出错判定用独立 RNG 子流，便于单测 |
| S5 | 状态机更新 | 疲劳/卧床/地基不稳 的进入与退出；`streak` 计数 | 卧床直接吞掉后续 2 日（S2 被跳过，S3 照常） |
| S6 | 事件与目标 | 事件抽取（docs/02 §5 算法）→ 等待玩家选择 → 目标重算 → 终局检查 | 事件抽取与**玩家选择**是两个动作：抽取在 S6 内完成，`resolveTurn` 返回后由 `chooseEventOption()` 再走一次效果应用 |

纯函数约束：`resolveTurn(state, input)` 对同一 `state` 必须给出同一结果（RNG 状态在 state 内推进）。这使 docs/02 §9 的蒙特卡洛模拟只需循环调用它。

---

## 4. 数值公式模块（`src/core/formulas.ts`）

每个公式一个纯函数，**一函数一测试**，输入输出全是数字，覆盖率要求 100%。

```ts
export const priceCoef        = (reputation: number) => 0.7 + (reputation / 100) * 0.6
export const orderChanceCount = (traffic: number) => Math.min(3, Math.floor(traffic / 30))
export const trafficDecayed   = (traffic: number, rate: number) => traffic * rate
export const staffQualityCap  = (knowledge: number) => 40 + knowledge * 0.6
export const learnExpMult     = (knowledge: number) => 1 + knowledge / 200
export const contentTrafficMult = (knowledge: number) => 1 + knowledge / 150
export const qualityScore     = (ctx: QualityCtx) => clamp(0, 100, /* docs/02 §3.2 */)
export const epCostOf         = (card: ActionCard, slot: SlotIndex, mods: ModSet) => /* … */
export const deliveryProgress = (ctx: DeliveryCtx) => /* … */
export const dayEnergyNet     = (used: number, recovered: number) => recovered - used
export const fatigueNext      = (streak: number, net: number, state: FatigueState) => FatigueState
export const bankruptcyCheck  = (cash: number) => cash <= BALANCE.money.bankruptAt
```

`ModSet` 是**所有倍率的汇聚点**（职业/天赋/工具/技能/员工/状态 → 一张扁平修正表）。加任何新机制都只往 `ModSet` 里加条目，不改公式本体。调试面板（FR-1004）直接把它打印出来——这也是数值可解释性的实现路径。

---

## 5. EventEngine（`src/core/EventEngine.ts`）

```ts
export interface EventSource { draw(ctx: DrawContext): Promise<GameEvent> }   // preset 与 ai 各实现一个

export class EventEngine implements EventSource {
  constructor(private packs: { preset: PresetEventPack; ai?: AiEventProvider }) {}
  async draw(ctx) {
    const ev = this.packs.ai?.popFromQueue() ?? this.pickPreset(ctx)   // 队列优先，永不阻塞
    return validateAndClamp(ev)                                        // docs/06 §4.4
  }
  pickPreset(ctx: DrawContext): GameEvent   // 过滤 → 加权 → 冷却 → 一次性 → 保底
}
```
- `draw` 返回 `Promise` 但**内部不含网络等待**：AI 结果只从预取队列取（docs/06 §4.2），队空即用 preset。这是「慢网络不影响游戏」的结构性保证。
- 抽取算法可单测：给定 10 000 次抽取，验证每关事件数落在 6~12（docs/02 §9）。
- `applyChoice(event, optionId, state)` → `Resources` delta，是玩家选择的唯一落点。

---

## 6. AIService（`src/core/AIService.ts` + `src/ai/providers/*`）

```ts
export interface AiProvider {
  readonly kind: 'preset' | 'ollama' | 'remote'
  probe(): Promise<ProbeResult>
  generate(req: GenerationRequest, signal: AbortSignal): Promise<GenerationResult>
  stream?(req: GenerationRequest, signal: AbortSignal): AsyncIterable<string>
}
export interface AiService {
  prefetch(n: number): Promise<void>          // 空闲时喂队列
  popEvent(): GameEvent | null                // 同步取，队空返回 null
  status(): AiStatus                          // 设置页 badge 数据源
  disable(reason: string): void               // 连续失败后本局自动关闭
}
```
- `AiConfig = { provider, baseUrl, model, apiKey?, timeout, maxRetries }`，解析优先级：**URL 查询串 > localStorage 用户设置 > 构建期 env > 内置默认**。内置默认恒为 `preset`。
- 生产构建**默认 preset**（避免公网用户因没装 Ollama 而看到报错），与附件 §7 的环境变量方案一致但去掉 `VITE_AI_API_KEY`（docs/06 §2.1-C4）。
- 上层只见 `AiService`，Provider 可增删；新增 Provider 不改 `core/`（FR-1101a 的验收点）。

---

## 7. ContentPack（`src/content/`）

```ts
export interface ContentPack { version: number; events: GameEvent[]; orders: OrderSpec[]
  tools: Tool[]; skills: Skill[]; staff: Dept[]; talents: Talent[]; endings: Ending[]; stages: StageSpec[] }
export function loadPack(): ContentPack          // 静态 import，MVP 不做远程拉取
export function validatePack(p: unknown): ContentPack   // zod，失败即构建失败
```
关卡/结局是数据（docs/05 §7~8），逻辑只做「按序求值」：`evaluateEndings(state, rules)` 返回首个命中项，末条必须是 `else`。

---

## 8. SaveSystem（`src/core/SaveSystem.ts`）

```ts
export interface StoragePort { get(k: string): Promise<string | null>
                               set(k: string, v: string): Promise<void>
                               remove(k: string): Promise<void> }
// 实现：WebStorageAdapter（localStorage 同步 + 失败落 IndexedDB）；Node 测试用 MemoryAdapter
```

| 项 | 规格 |
|---|---|
| key | `opc.save.v1`（活动存档）· `opc.meta.v1`（局数/历史结局墙）· `opc.settings.v1` |
| 载荷 | **优先方案**：`{ meta, inputLog: TurnInput[], choices, role }`——用重放重建状态，天然压缩到 <10 KB 且可做「导入文本码」(FR-1002) |
| 兜底 | 重放成本过高时（>200 回合）追加 `stateSnapshot`，读档时校验 `hash(replay) === hash(snapshot)`，不一致则以 snapshot 为准并上报 `save_replay_mismatch` |
| 写入时机 | 每日结算完成后 + 事件选择后；防抖 300 ms |
| 版本迁移 | `migrations: Record<fromVersion, (raw) => raw>`，链式升级到当前 `schemaVersion` |
| 完整性 | `checksum`(crc32) 前缀；不匹配 → 备份为 `opc.save.v1.broken-<ts>` 并新开（FR-102a） |
| 配额 | `set` 抛 `QuotaExceededError` → 保留内存态 + `tx.err.save.quota`（FR-1001b） |
| 不含 | 远程 API Key（docs/06 §6）、埋点身份标识 |

---

## 9. Telemetry（`src/telemetry/`）

```ts
export type AnalyticsEvent =
  | { n: 'session_start'; p: { via: 'direct'|'share'|'search' } }
  | { n: 'role_created'; p: { classId: string; talentId: string } }
  | { n: 'day_end'; p: { day: number; stage: number; res: Resources; cards: string[] } }
  | { n: 'event_resolved'; p: { eventId: string; choice: number; source: 'preset'|'ai' } }
  | { n: 'stage_end'; p: { stage: number; done: number; from: number; to: number } }
  | { n: 'game_end'; p: { endingId: string; days: number; income: number } }
  | { n: 'share_clicked' } | { n: 'ai_fallback'; p: { reason: string } } …
```
白名单类型（TS 联合 + 运行时 assert），字段之外的数据一律不发（NFR-PRIV-1）。`day_end` 每日 1 条，量可控；本地模式不采集 IP（自建 Umami DNT 设置，docs/09 §4）。

---

## 10. 视图端口与 UI 层边界（`ui/` + `selectors/`）

平台替换的**唯一成本面**。core 层通过端口描述「需要呈现什么」，不描述「怎么画」：

```ts
export interface ViewPort {
  showDay(state, dayView: DayView): void           // 由 core 产出纯数据视图模型
  showEvent(event: GameEvent, preview: PreviewHints): Promise<number>  // resolve 选项下标
  showSettlement(result: TurnResult): Promise<void>
  showStageSettle(view: StageSettleView): Promise<StageSettleChoice>
  showEnding(view: EndingView): void
  toast(textKey: string, tone: 'info'|'warn'|'danger'): void
}
```
- 视图模型（`DayView` 等）由 core 的 `selectors` 生成，UI 层只负责排版与动效，**不参与任何数值计算**（避免双份真相，docs/03 §9 P2）。
- 屏幕切换与生命周期在 `app/ScreenStack` + `AppController`，其内部只调 `ViewPort`。
- 小游戏适配 = 用 canvas UI 引擎重写 `ui/` + `selectors/` 的排版部分，换 `platform/` 适配器实现；`core/`、`content/`、`ai/` 不动（成本模型见 docs/03 §9，工序见 docs/11 §3）。

---

## 11. 错误与结果约定

```ts
export type Result<T, E = CoreError> = { ok: true; value: T } | { ok: false; error: E }
```
| 层 | 处理 |
|---|---|
| core | **不 throw**（S1 的非法输入除外，那是调用方 bug）；一切业务失败用 `Result` |
| ai | throw 内部吞掉，转 `AiStatus` + 降级 |
| render/app | 捕获、显示 `tx.err.*`、上报 |

用户可见错误文案一律走 docs/05 §9 的 `tx.err.*`（说清「为什么 + 下一步」，一行）。

---

## 12. 单测与模拟清单

| 目标 | 内容 |
|---|---|
| formulas | 每个公式 100% 覆盖，边界（0 精力、负现金、100 信誉）必测 |
| SimEngine | 六步顺序的快照测试；`resolveTurn` 重放确定性（同 seed 同结果） |
| EventEngine | 抽取分布、冷却、保底、一次性；10 000 次分布断言 |
| SaveSystem | 迁移链、checksum 损坏、配额溢出、重放一致性 |
| 平衡回归 | 4 职业 × 3 策略 × 1000 局，输出 docs/balance/*.csv，门禁见 docs/02 §9 |
| 契约 | AiProvider 三实现同 schema（docs/06 §9） |
| 架构 | `check-arch.ts` import 图；`check-copy.ts` 硬编码中文检测 |
