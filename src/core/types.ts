/**
 * core 层类型契约（docs/04 §1、§2）。
 * 本文件禁止 import 任何 DOM / 框架 / 引擎（docs/03 §9 P1，由 check-arch 阻断）。
 */

export type ResourceKey = 'cash' | 'energy' | 'reputation' | 'traffic' | 'knowledge' | 'compliance'
export type Resources = Record<ResourceKey, number>

export type StageId = 1 | 2 | 3
export type SlotIndex = 0 | 1 | 2
export type StatusFlag = 'fatigued' | 'bedridden' | 'shakyFoundation'
export type ActionKind = 'produce' | 'build' | 'recover' | 'private'
/**
 * 事件主题是领域枚举（同时是内容表与权重规则的 key），不是文案。
 * 代码里比较标签一律用 TAG.*，避免中文字面量散落（check-copy 会抓）。
 */
export const TAG = {
  cashflow: '客户与现金流', // copy-ok
  perfection: '完美主义', // copy-ok
  hype: '追风口', // copy-ok
  health: '健康透支', // copy-ok
  tool: '工具与AI依赖', // copy-ok
  compliance: '合规与风险', // copy-ok
  platform: '竞争与平台', // copy-ok
} as const

export type EventTag = (typeof TAG)[keyof typeof TAG]
export const EVENT_TAGS: readonly EventTag[] = Object.values(TAG)

/** 可序列化的随机数状态（存档续玩时随机序列必须可续，docs/04 §2） */
export interface RngState {
  a: number
  b: number
  c: number
  d: number
}

// ── 行动 ────────────────────────────────────────────────────────────
export interface ActionCard {
  id: string
  nameKey: string
  kind: ActionKind
  epCost: number
  unlockedFromDay: number
  /** 解锁的资源阈值，如 { knowledge: [15, Infinity] } */
  requiresKnowledge?: number
  requiresStaffDept?: string
  /** 一次事件/一日内只能选一次的卡 */
  unique?: boolean
}

export interface ActionPlan {
  cardId: string
  /** 交付订单必须指定订单 id */
  orderId?: string
  /** 学习指定技能 id */
  skillId?: string
  /** 搭建 AI 员工指定部门 id */
  deptId?: string
}

export type TurnInput = readonly [ActionPlan | null, ActionPlan | null, ActionPlan | null]

// ── 订单 ────────────────────────────────────────────────────────────
export type OrderStatus = 'offered' | 'active' | 'completed' | 'lost'

export interface Order {
  id: string
  specId: string
  clientKey: string
  price: number
  workTotal: number
  workDone: number
  expectedQuality: number
  acceptedDay: number
  deadlineDay: number
  status: OrderStatus
  reworks: number
  /** 已收预付，交付完成时只结余额 */
  prepaid: number
}

export interface OrderSpec {
  id: string
  nameKey: string
  clientKey: string
  priceMin: number
  priceMax: number
  work: number
  expectedQuality: number
  durationDays: number
  requiresReputation: number
  allowPrepay: boolean
}

// ── 事件 ────────────────────────────────────────────────────────────
export interface EventEffects {
  cash?: number
  energy?: number
  reputation?: number
  traffic?: number
  knowledge?: number
  compliance?: number
}

export interface EventChoice {
  text: string
  effects: EventEffects
  feedback: string
  risk?: { chance: number; altEffects: EventEffects; altFeedback: string }
  annotation?: string
  /** 连锁后续：选定后 delayDays 天强制触发指定事件（迭代 P1-2，结果分支的时间维度） */
  chain?: { eventId: string; delayDays: number }
}

export interface GameEvent {
  id: string
  title: string
  tag: EventTag
  stageRange: [StageId, StageId]
  /** 资源阈值条件；键名与 ResourceKey 一致，含义为「比较运算符 + 阈值」 */
  condition?: Partial<Record<keyof Resources | 'lateNights' | 'deliveriesPaid' | 'reworkTotal' | 'totalIncome', [
    '<' | '<=' | '>' | '>=',
    number,
  ]>>
  weight: number
  cooldownDays?: number
  onceOnly?: boolean
  description: string
  choices: EventChoice[]
  /** 脚本事件：由关卡按 day 区间强制触发，不参与权重抽取 */
  scripted?: { dayMin: number; dayMax: number; stage: StageId }
  /** 现实注解（docs/01 FR-406，MVP 可留空，P1 批量补） */
  annotation?: string
}

export interface ResolvedEvent {
  event: GameEvent
  choiceIndex: number
  appliedEffects: EventEffects
  riskHit: boolean
  feedback: string
  source: 'preset' | 'ai'
}

// ── 结算输出 ────────────────────────────────────────────────────────
export interface AppliedAction {
  slot: SlotIndex
  cardId: string
  epCost: number
  ok: boolean
  skippedReason?: 'insufficientEnergy' | 'insufficientCash' | 'bedridden' | 'noTarget' | 'stageCap'
  summary: { key: string; params?: Record<string, string | number> }
  delta: EventEffects
  orderId?: string
  quality?: number
}

export interface OrderMutation {
  orderId: string
  kind: 'offered' | 'accepted' | 'progress' | 'completed' | 'rework' | 'overdue' | 'expired' | 'lost'
  amount?: number
  reason?: { key: string; params?: Record<string, string | number> }
}

export interface GoalProgressItem {
  id: string
  kind: 'main' | 'side'
  descKey: string
  current: number
  target: number
  op: '>=' | '<='
  done: boolean
}

export interface GoalProgress {
  stage: StageId
  items: GoalProgressItem[]
  mainDone: number
  mainTotal: number
}

export interface Settlement {
  income: number
  fixedCost: number
  passiveIncome: number
  energyRecovered: number
  energyUsed: number
  staffIncome: number
  staffTraffic: number
  staffKnowledge: number
  /** 本日为「关间休整」多出来的恢复（已含在 energyRecovered 里） */
  restBonus: number
  /** 自然衰减，负值；结算面板用它解释「什么都没做流量也在掉」 */
  trafficDecay: number
  knowledgeDecay: number
  /** 工具等修正项带来的每日合规变化 */
  complianceDrift: number
  /** 订单结果与员工出错带来的资源效应（信誉/口碑流量/知识）；现金已在 income 里，不重复计 */
  orderEffects: EventEffects
  /** 本日到期兑现的「延后效果」资源变化，以及它们来自哪条伏笔 */
  dueEffects: EventEffects
  dueNotes: string[]
}

export type TurnOutcome =
  | { kind: 'continue' }
  | { kind: 'stageEnd'; stage: StageId; mainDone: number }
  | { kind: 'bankrupt' }
  | { kind: 'healthCollapse' }
  | { kind: 'gameEnd'; endingId: string }

export interface TurnResult {
  day: number
  applied: AppliedAction[]
  settlement: Settlement
  event?: ResolvedEvent
  orders: OrderMutation[]
  goalProgress: GoalProgress
  statusChanged: StatusFlag[]
  staffErrors: { dept: string }[]
  flags: { reducedOutput: boolean; lateNight: boolean }
  /** 本日六项资源的净变化（结算面板的合计行，必须与 HUD 一致） */
  resourceDelta: Partial<Resources>
  outcome: TurnOutcome
}

// ── 日志与存档 ──────────────────────────────────────────────────────
export interface DailyRecord {
  day: number
  stage: StageId
  slots: (ActionPlan | null)[]
  event?: { eventId: string; choiceIndex: number; source: 'preset' | 'ai' }
  snapshot: Resources
  income: number
  cost: number
  flags: StatusFlag[]
}

export interface RecentChoice {
  eventId: string
  tag: EventTag
  choiceIndex: number
}

// ── 子系统 ──────────────────────────────────────────────────────────
export interface ToolSpec {
  id: string
  nameKey: string
  monthlyCost: number
  /** 效果一律为倍率或阈值修正，写进 ModSet（docs/02 §6.2） */
  mods: Partial<ModDelta>
  sideEffectKey?: string
}

export interface SkillSpec {
  id: string
  nameKey: string
  affects: SkillTarget
  perLevel: number
  learnCostCash: number
}

export type SkillTarget = 'delivery' | 'content' | 'price' | 'staffQuality'

export interface StaffDeptSpec {
  id: string
  nameKey: string
  buildCost: number
  buildEp: number
  upkeepPerDay: number
  /** 被动产出类型 */
  passive: 'delivery' | 'traffic' | 'costCut'
  linkedSkill: string
}

export interface ClassSpec {
  id: string
  nameKey: string
  start: Resources
  mods: Partial<ModDelta>
  talents: string[]
}

/**
 * 所有倍率/阈率的汇聚点（docs/04 §4）。
 * mult 为乘性（1 = 无修正），add 为加性，flat 为绝对值修正。
 */
export interface ModDelta {
  deliveryProgressMult: number
  contentTrafficMult: number
  priceMult: number
  qualityAdd: number
  learnEpAdd: number
  buildStaffEpAdd: number
  networkRepAdd: number
  staffQualityAdd: number
  upkeepMult: number
  trafficDecayOverride: number
  bankruptOverride: number
  livingCostAdd: number
  bigOrderRepReqAdd: number
  eventRiskMult: number
  recoverAdd: number
  compliancePerDay: number
  passiveIncomePerDay: number
  expectedQualityAdd: number
  contentEpAdd: number
  deliverEpAdd: number
  orderChanceMult: number
}

export type ModSet = Readonly<ModDelta>

export interface TalentSpec {
  id: string
  classId: string
  nameKey: string
  descKey: string
  mods: Partial<ModDelta>
  /** 天赋直接改变开局资源（如「私域存量」初始流量 +20） */
  start?: Partial<Resources>
}

export interface StageSpec {
  id: StageId
  nameKey: string
  days: number
  goals: GoalSpec[]
}

export interface GoalSpec {
  id: string
  kind: 'main' | 'side'
  metric: keyof Resources | 'totalIncome' | 'deliveriesPaid' | 'staffDays'
  op: '>=' | '<='
  target: number
  descKey: string
}

export interface EndingRule {
  id: string
  nameKey: string
  loglineKey: string
  /** 空数组 = 兜底结局；条件按序求值，首个命中即结束（docs/02 §7.3） */
  requires: { metric: GoalSpec['metric'] | 'energy' | 'fatigueFree'; op: '>=' | '<='; target: number }[]
  order: number
}

// ── 状态 ────────────────────────────────────────────────────────────
export interface GameMeta {
  schemaVersion: number
  contentVersion: number
  seed: number
  createdAt: number
  nickname: string
  classId: string
  talentId: string
}

export interface GameState {
  meta: GameMeta
  day: number
  stage: StageId
  res: Resources
  flags: StatusFlag[]
  streak: { negativeEnergy: number; positiveEnergy: number; quietDays: number; lateNights: number; bedCount: number }
  orders: Order[]
  tools: string[]
  staff: { dept: string; startedDay: number; quality: number }[]
  skills: Record<string, { level: number; exp: number }>
  learningsThisStage: number
  trackSwitches: number
  stats: { totalIncome: number; deliveriesPaid: number; reworkTotal: number; nightWork: number }
  effects: { id: string; dueDay: number; effects: EventEffects; noteKey: string }[]
  eventState: { usedOnce: string[]; lastUsedDay: Record<string, number>; recent: RecentChoice[] }
  slots: (ActionPlan | null)[]
  timers: {
    shakyDays: number
    extraDays: number
    bedDays: number
    privateBuffer: number
    restDays: number
    /** 连锁后续事件（迭代 P1-2）：到 dueDay 强制触发，触发后清空 */
    followUp: { eventId: string; dueDay: number } | null
  }
  history: DailyRecord[]
  rng: RngState
  phase: 'planning' | 'awaitEvent' | 'ended'
  pendingEvent?: { event: GameEvent; preview: PreviewHints }
  endingId?: string
}

export interface PreviewHints {
  /** 选项的预估影响文本（docs/01 FR-404），由 core 生成，UI 只排版 */
  hints: { key: string; params?: Record<string, string | number> }[]
  hasRisk: boolean
}

export interface TurnOutcomeBundle {
  result: TurnResult
  state: GameState
}

/**
 * 内容包契约。定义在 core（而非 content），使 core 不反向依赖内容模块；
 * content/pack.ts 负责构造并校验它。
 */
export interface ContentPack {
  version: number
  classes: readonly ClassSpec[]
  talents: readonly TalentSpec[]
  actions: readonly ActionCard[]
  orders: readonly OrderSpec[]
  tools: readonly ToolSpec[]
  skills: readonly SkillSpec[]
  staff: readonly StaffDeptSpec[]
  events: readonly GameEvent[]
  stages: readonly StageSpec[]
  endings: readonly EndingRule[]
  terminals: { bankrupt: { nameKey: string; lineKey: string }; healthCollapse: { nameKey: string; lineKey: string } }
  texts: Readonly<Record<string, string>>
}
