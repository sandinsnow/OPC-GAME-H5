import { BALANCE } from '../core/balance'
import { evaluateEnding, missedFor } from '../core/endingEngine'
import { bankruptAt, contentKnowledgeMult, energyCap, epCostOf, staffQualityCap } from '../core/formulas'
import { insights, keyDecisions } from '../core/insights'
import { computeMods, estimateQuality, skillsOf, staffDaysRun } from '../core/gameState'
import { goalProgress, stageLength } from '../core/goalEngine'
import { t } from '../content/texts'
import type {
  ActionCard,
  ActionPlan,
  ContentPack,
  EventEffects,
  GameState,
  ResourceKey,
  StageId,
  StatusFlag,
  TurnResult,
} from '../core/types'

/**
 * ViewModel 构造（docs/04 §10）。所有数值在这里算完，UI 只排版。
 * 这样小游戏阶段替换 UI 时，视图逻辑不用重写一遍数值。
 */

const RES_ORDER: ResourceKey[] = ['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance']
const EP_ADD: Record<string, keyof ReturnType<typeof computeMods>> = {
  deliver: 'deliverEpAdd',
  content: 'contentEpAdd',
  learn: 'learnEpAdd',
  buildStaff: 'buildStaffEpAdd',
}

export interface ResourceCell {
  key: ResourceKey
  labelKey: string
  value: number
  display: string
  warning: boolean
}

export interface CardView {
  id: string
  nameKey: string
  descKey: string
  ep: number
  available: boolean
  reasonKey?: string
  hintParams?: Record<string, string | number>
  targets?: { id: string; labelKey: string; params?: Record<string, string | number> }[]
}

export interface SlotView {
  index: 0 | 1 | 2
  labelKey: string
  plan: ActionPlan | null
  nameKey?: string
  ep?: number
  isNightProduce: boolean
}

export interface OrderView {
  id: string
  nameKey: string
  clientKey: string
  price: number
  workDone: number
  workTotal: number
  percent: number
  daysLeft: number
  expectedQuality: number
  active: boolean
}

export interface GoalView {
  id: string
  descKey: string
  params: Record<string, number | string>
  current: number
  target: number
  done: boolean
  kind: 'main' | 'side'
}

export interface DayView {
  day: number
  dayLength: number
  stage: number
  stageNameKey: string
  resources: ResourceCell[]
  energyCap: number
  flags: { flag: StatusFlag; labelKey: string }[]
  slots: SlotView[]
  cards: CardView[]
  orders: OrderView[]
  offered: OrderView[]
  goals: GoalView[]
  mainDone: number
  mainTotal: number
  bedridden: boolean
  staffDays: number
  /** 关间休整剩余天数（docs/02 §4.3） */
  restDays: number
  /** 当前可交付质量估计值，用于和「客户期望质量」比较（docs/01 AC-304a） */
  qualityNow: number
}

const FLAG_LABEL: Record<StatusFlag, string> = {
  fatigued: 'tx.hud.status.fatigued',
  bedridden: 'tx.hud.status.bedridden',
  shakyFoundation: 'tx.hud.status.shakyFoundation',
}

export function dayView(state: GameState, pack: ContentPack): DayView {
  const mods = computeMods(state, pack)
  const cap = energyCap(state.flags.includes('fatigued'))
  const resources: ResourceCell[] = RES_ORDER.map((key) => {
    const value = state.res[key]
    return {
      key,
      labelKey: `tx.res.${key}`,
      value,
      display: key === 'cash' ? String(Math.round(value)) : String(Math.round(value * 10) / 10),
      warning:
        (key === 'energy' && value < BALANCE.energy.lowThreshold) ||
        (key === 'cash' && value < BALANCE.money.livingCostPerDay * 7) ||
        (key === 'compliance' && value < 30),
    }
  })

  const active = state.orders.filter((order) => order.status === 'active')
  const offered = state.orders.filter((order) => order.status === 'offered')
  const skills = skillsOf(state, pack)

  const cards: CardView[] = pack.actions.map((card) => cardView(card, state, pack, mods, skills, active))

  const slots: SlotView[] = state.slots.map((plan, index) => {
    const card = plan ? pack.actions.find((item) => item.id === plan.cardId) : undefined
    return {
      index: index as 0 | 1 | 2,
      labelKey: `tx.hud.slot.${index}`,
      plan,
      nameKey: card?.nameKey,
      ep: card ? epCostOf(card.epCost, index, mods, card.id in EP_ADD ? mods[EP_ADD[card.id] as keyof typeof mods] : 0) : undefined,
      isNightProduce: index === 2 && card?.kind === 'produce',
    }
  })

  const progress = goalProgress(state, pack)
  const stage = pack.stages.find((item) => item.id === state.stage)!
  const goals: GoalView[] = progress.items.map((item) => ({
    id: item.id,
    descKey: item.descKey,
    params: { target: item.target },
    current: Math.round(item.current * 10) / 10,
    target: item.target,
    done: item.done,
    kind: item.kind,
  }))

  return {
    day: state.day,
    dayLength: stageLength(state, pack),
    stage: state.stage,
    stageNameKey: stage.nameKey,
    resources,
    energyCap: cap,
    flags: state.flags.map((flag) => ({ flag, labelKey: FLAG_LABEL[flag] })),
    slots,
    cards,
    orders: [...active, ...offered].map((order) => orderView(order, state)),
    offered: offered.map((order) => orderView(order, state)),
    goals,
    mainDone: progress.mainDone,
    mainTotal: progress.mainTotal,
    bedridden: state.timers.bedDays > 0,
    restDays: state.timers.restDays,
    staffDays: staffDaysRun(state, state.day),
    qualityNow: Math.round(estimateQuality(state, pack)),
  }
}

function cardView(
  card: ActionCard,
  state: GameState,
  pack: ContentPack,
  mods: ReturnType<typeof computeMods>,
  skills: ReturnType<typeof skillsOf>,
  active: GameState['orders'],
): CardView {
  const epAdd = card.id in EP_ADD ? mods[EP_ADD[card.id] as keyof typeof mods] : 0
  const ep = epCostOf(card.epCost, 0, mods, epAdd)
  const base: CardView = {
    id: card.id,
    nameKey: card.nameKey,
    descKey: card.nameKey + '.desc',
    ep,
    available: true,
    hintParams: hintParamsFor(card, state, pack, mods, skills),
  }
  if (state.day < card.unlockedFromDay) return { ...base, available: false, reasonKey: 'tx.common.locked' }
  if (card.requiresKnowledge !== undefined && state.res.knowledge < card.requiresKnowledge) {
    return { ...base, available: false, reasonKey: 'tx.action.needKnowledge', hintParams: { n: card.requiresKnowledge } }
  }
  if (card.id === 'deliver' && active.length === 0) {
    return { ...base, available: false, reasonKey: 'tx.action.needOrder' }
  }
  if (card.id === 'buildStaff' && pack.staff.every((dept) => state.staff.some((built) => built.dept === dept.id))) {
    return { ...base, available: false, reasonKey: 'tx.common.none' }
  }
  if (card.id === 'deliver') {
    return { ...base, targets: active.map((order) => ({ id: order.id, labelKey: 'tx.order.progress', params: { done: Math.round(order.workDone), total: order.workTotal } })) }
  }
  if (card.id === 'buildStaff') {
    return {
      ...base,
      targets: pack.staff
        .filter((dept) => !state.staff.some((built) => built.dept === dept.id))
        .map((dept) => ({ id: dept.id, labelKey: dept.nameKey, params: { cost: dept.buildCost } })),
    }
  }
  if (card.id === 'learn') {
    return {
      ...base,
      targets: pack.skills
        .filter((spec) => (state.skills[spec.id]?.level ?? 0) < BALANCE.skill.maxLevel)
        .map((spec) => ({ id: spec.id, labelKey: spec.nameKey, params: { n: state.skills[spec.id]?.level ?? 0 } })),
    }
  }
  return base
}

function hintParamsFor(
  card: ActionCard,
  state: GameState,
  pack: ContentPack,
  mods: ReturnType<typeof computeMods>,
  skills: ReturnType<typeof skillsOf>,
): Record<string, string | number> {
  switch (card.id) {
    case 'content':
      return {
        traffic: round1(
          BALANCE.actions.content.traffic *
            (1 + skills.content) *
            mods.contentTrafficMult *
            contentKnowledgeMult(state.res.knowledge),
        ),
      }
    case 'learn':
      return { exp: BALANCE.actions.learn.exp }
    case 'admin':
      return { cost: -BALANCE.actions.admin.cash }
    case 'network':
      return { rep: BALANCE.actions.network.reputation + mods.networkRepAdd }
    case 'buildStaff':
      return { cost: pack.staff[0]?.buildCost ?? 0 }
    case 'rest':
      return { n: BALANCE.energy.restInstant, recover: BALANCE.energy.restDayRecover }
    default:
      return {}
  }
}

function orderView(order: GameState['orders'][number], state: GameState): OrderView {
  return {
    id: order.id,
    nameKey: `tx.order.${order.specId.split('_')[1] ?? 'small'}`,
    clientKey: order.clientKey,
    price: order.price,
    workDone: Math.round(order.workDone),
    workTotal: order.workTotal,
    percent: Math.min(100, Math.round((order.workDone / order.workTotal) * 100)),
    daysLeft: order.deadlineDay - state.day,
    expectedQuality: order.expectedQuality,
    active: order.status === 'active',
  }
}

// ── 抽屉 ────────────────────────────────────────────────────────────
export interface ToolsView {
  items: { id: string; nameKey: string; descKey: string; monthlyCost: number; subscribed: boolean; sideKey?: string }[]
  upkeepPerDay: number
}

export function toolsView(state: GameState, pack: ContentPack): ToolsView {
  const mods = computeMods(state, pack)
  return {
    items: pack.tools.map((tool) => ({
      id: tool.id,
      nameKey: tool.nameKey,
      descKey: tool.nameKey + '.desc',
      monthlyCost: tool.monthlyCost,
      subscribed: state.tools.includes(tool.id),
      sideKey: tool.sideEffectKey,
    })),
    upkeepPerDay: Math.round(
      (pack.tools.reduce((sum, tool) => sum + (state.tools.includes(tool.id) ? tool.monthlyCost / 30 : 0), 0) *
        mods.upkeepMult +
        state.staff.reduce((sum, dept) => sum + (pack.staff.find((item) => item.id === dept.dept)?.upkeepPerDay ?? 0), 0)) *
        10,
    ) / 10,
  }
}

export interface StaffView {
  qualityCap: number
  built: { id: string; nameKey: string; descKey: string; days: number; quality: number; upkeep: number; cap: number }[]
  available: { id: string; nameKey: string; descKey: string; buildCost: number; buildEp: number; upkeep: number }[]
}

export function staffView(state: GameState, pack: ContentPack): StaffView {
  const cap = staffQualityCap(state.res.knowledge)
  const mods = computeMods(state, pack)
  return {
    qualityCap: Math.round(cap),
    built: state.staff.map((dept) => {
      const spec = pack.staff.find((item) => item.id === dept.dept)!
      return { id: spec.id, nameKey: spec.nameKey, descKey: spec.nameKey + '.desc', days: state.day - dept.startedDay, quality: Math.round(dept.quality), upkeep: spec.upkeepPerDay, cap: Math.round(cap) }
    }),
    available: pack.staff
      .filter((spec) => !state.staff.some((dept) => dept.dept === spec.id))
      .map((spec) => ({
        id: spec.id,
        nameKey: spec.nameKey,
        descKey: spec.nameKey + '.desc',
        buildCost: spec.buildCost,
        buildEp: spec.buildEp + mods.buildStaffEpAdd,
        upkeep: spec.upkeepPerDay,
      })),
  }
}

export interface SkillView {
  items: {
    id: string
    nameKey: string
    descKey: string
    level: number
    exp: number
    maxLevel: number
    cost: number
    /** 面板内能不能直接学（与结算时的判据同源，避免点了才知道做不成） */
    canLearn: boolean
    learnReasonKey?: string
  }[]
  learnedThisStage: number
  maxPerStage: number
}

export function skillsView(state: GameState, pack: ContentPack): SkillView {
  return {
    items: pack.skills.map((spec) => {
      const skill = state.skills[spec.id] ?? { level: 0, exp: 0 }
      const known = Object.keys(state.skills).length
      let canLearn = skill.level < BALANCE.skill.maxLevel && state.res.cash >= spec.learnCostCash
      let reasonKey: string | undefined
      if (skill.level >= BALANCE.skill.maxLevel) reasonKey = 'tx.skill.max'
      else if (state.res.cash < spec.learnCostCash) reasonKey = 'tx.err.cash'
      else if (known >= BALANCE.skill.learnPerStage && skill.exp === 0 && skill.level === 0) reasonKey = 'tx.skill.stageCap'
      else if (!canLearn) reasonKey = 'tx.skill.max'
      canLearn = reasonKey === undefined
      return {
        id: spec.id,
        nameKey: spec.nameKey,
        descKey: spec.nameKey + '.desc',
        level: skill.level,
        exp: Math.round(skill.exp),
        maxLevel: BALANCE.skill.maxLevel,
        cost: spec.learnCostCash,
        canLearn,
        learnReasonKey: reasonKey,
      }
    }),
    learnedThisStage: Object.keys(state.skills).length,
    maxPerStage: BALANCE.skill.learnPerStage,
  }
}

// ── 事件与结局 ──────────────────────────────────────────────────────
export interface EventView {
  id: string
  title: string
  description: string
  tag: string
  sourceLabelKey: string
  choices: { index: number; text: string; effects: { key: ResourceKey; value: number }[]; hasRisk: boolean }[]
  annotation?: string
}

export function eventView(state: GameState): EventView {
  const pending = state.pendingEvent
  if (!pending) throw new Error('没有待处理事件')
  return {
    id: pending.event.id,
    title: pending.event.title,
    description: pending.event.description,
    tag: pending.event.tag,
    sourceLabelKey: 'tx.event.source.preset',
    choices: pending.event.choices.map((choice, index) => ({
      index,
      text: choice.text,
      effects: RES_ORDER.filter((key) => (choice.effects[key] ?? 0) !== 0).map((key) => ({ key, value: choice.effects[key]! })),
      hasRisk: choice.risk !== undefined,
    })),
    annotation: pending.event.annotation,
  }
}

export interface EndingView {
  endingId: string
  nameKey: string
  loglineKey: string
  days: number
  income: number
  deliveries: number
  eventCount: number
  decisions: { day: number; title: string; choiceText: string }[]
  missed: { labelKey: string; target: number; current: number }[]
  insights: { key: string; params: Record<string, number | string> }[]
  terminal?: 'bankrupt' | 'healthCollapse'
  terminalKeys?: { nameKey: string; lineKey: string }
}

export function endingView(state: GameState, pack: ContentPack): EndingView {
  const rule = evaluateEnding(state, pack)
  const bankrupt = state.res.cash <= bankruptAt(computeMods(state, pack))
  const health = state.streak.bedCount >= BALANCE.energy.bedCountForCollapse
  const terminal = bankrupt ? 'bankrupt' : health ? 'healthCollapse' : undefined
  return {
    endingId: state.endingId ?? rule.id,
    nameKey: rule.nameKey,
    loglineKey: rule.loglineKey,
    days: Math.max(1, state.day - 1),
    income: Math.round(state.stats.totalIncome),
    deliveries: state.stats.deliveriesPaid,
    eventCount: state.history.filter((record) => record.event).length,
    decisions: keyDecisions(state, pack).map((item) => ({ day: item.day, title: item.title, choiceText: item.choiceText })),
    missed: missedFor(state, pack).map((item) => ({
      labelKey: metricLabel(item.metric),
      target: item.target,
      current: Math.round(item.current),
    })),
    insights: insights(state),
    terminal,
    terminalKeys: terminal ? pack.terminals[terminal] : undefined,
  }
}

function metricLabel(metric: string): string {
  switch (metric) {
    case 'totalIncome':
      return 'tx.ending.income'
    case 'deliveriesPaid':
      return 'tx.ending.deliveries'
    case 'staffDays':
      return 'tx.staff.title'
    case 'fatigueFree':
      return 'tx.hud.status.fatigued'
    default:
      return `tx.res.${metric}`
  }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

// ── 结算因果面板（docs/01 E2「失败是自己的错，且看得懂」） ──────────
/**
 * 呈现纪律：每个资源只在一处进明细账，避免同一笔钱在两个板块各出现一次。
 * 行动与事件行只列非现金非精力，现金归「收支」，精力归「精力」；
 * 合计行用 core 算好的净变化，因此与顶部资源条严格一致，明细对不上时余量单列。
 */
export interface RecapRow {
  id: string
  text: string
  chips?: { key: ResourceKey; value: number }[]
  tone?: 'pos' | 'neg' | 'warn' | 'muted'
}

export interface RecapSection {
  titleKey: string
  rows: RecapRow[]
}

export interface RecapView {
  day: number
  stage: number
  totals: { key: ResourceKey; value: number; display: string }[]
  sections: RecapSection[]
  warnings: { id: string; text: string }[]
  status: { flag: StatusFlag; labelKey: string }[]
  nextDay: number
  /** 本日关键变化：按绝对值取前三个非零资源变化（迭代 P1-4） */
  keyChanges: { key: ResourceKey; value: number; label: string }[]
  /** 异常归因分析（迭代 P1-6）：红字异常 → 问题 + 原因 + 建议 */
  diagnosis: { id: string; text: string }[]
}

/** 阶段总结（迭代 P1-7）：关键事件 + 阶段首尾资产对比 */
export interface StageSummaryView {
  events: { day: number; title: string }[]
  rows: { key: ResourceKey; label: string; start: string; now: string; delta: string }[]
}

export function stageSummaryView(state: GameState, pack: ContentPack, stage: StageId): StageSummaryView {
  const records = state.history.filter((record) => record.stage === stage)
  const start = records[0]?.snapshot ?? state.res
  const events = records
    .filter((record) => record.event)
    .map((record) => {
      const event = pack.events.find((item) => item.id === record.event!.eventId)
      return { day: record.day, title: event?.title ?? record.event!.eventId }
    })
  const rows = RES_ORDER.filter((key) => key !== 'energy').map((key) => {
    const before = round1(start[key] ?? 0)
    const after = round1(state.res[key] ?? 0)
    return {
      key,
      label: t(`tx.res.${key}`),
      start: signed(before),
      now: signed(after),
      delta: signed(round1(after - before)),
    }
  })
  return { events, rows }
}

/** 文案参数里允许直接引用另一个键（订单名等），渲染前先解开；sign 列出的键按正负号排版 */
function resolveParams(params?: Record<string, string | number>, sign?: string[]): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(params ?? {})) {
    if (typeof value === 'string' && value.startsWith('tx.')) out[key] = t(value)
    else out[key] = sign?.includes(key) && typeof value === 'number' ? signed(value) : value
  }
  return out
}

/** 数值列一律用排版减号，避免同一屏里混用 -150 与 −150 */
const signed = (value: number): string =>
  value > 0 ? `+${round1(value)}` : value < 0 ? `−${round1(Math.abs(value))}` : '0'

function chipsOf(effects: EventEffects, exclude: ResourceKey[]): { key: ResourceKey; value: number }[] {
  return RES_ORDER.filter((key) => !exclude.includes(key) && round1(effects[key] ?? 0) !== 0).map((key) => ({
    key,
    value: round1(effects[key] ?? 0),
  }))
}

const sumOf = (values: number[]): number => round1(values.reduce((sum, value) => sum + value, 0))

export function recapView(state: GameState, pack: ContentPack, result: TurnResult): RecapView {
  const s = result.settlement
  const eventEffects: EventEffects = result.event?.appliedEffects ?? {}

  // ── 1. 时间去哪了 ──
  const actionRows: RecapRow[] = []
  for (const slot of [0, 1, 2] as const) {
    const slotName = t(`tx.hud.slot.${slot}`)
    const hit = result.applied.find((item) => item.slot === slot)
    if (!hit) {
      actionRows.push({ id: `slot-${slot}`, text: t('tx.recap.slotEmpty', { slot: slotName }), tone: 'muted' })
      continue
    }
    const name = t(pack.actions.find((card) => card.id === hit.cardId)?.nameKey ?? 'tx.common.none')
    const detail = t(hit.summary.key, resolveParams(hit.summary.params))
    if (!hit.ok) {
      actionRows.push({ id: `slot-${slot}`, text: t('tx.recap.skipped', { slot: slotName, name, reason: detail }), tone: 'warn' })
      continue
    }
    actionRows.push({
      id: `slot-${slot}`,
      text: t('tx.recap.actionLine', { slot: slotName, name, ep: hit.epCost, detail }),
      chips: chipsOf(hit.delta, ['cash', 'energy']),
    })
  }

  // ── 2. 钱 ──
  const cashParts: number[] = []
  const moneyRows: RecapRow[] = []
  if (s.income !== 0) {
    cashParts.push(s.income)
    moneyRows.push({ id: 'income', text: t('tx.recap.income', { n: s.income }), tone: 'pos' })
    if (s.staffIncome !== 0) {
      moneyRows.push({ id: 'staffIncome', text: t('tx.recap.ofWhichStaff', { n: s.staffIncome }), tone: 'muted' })
    }
  }
  if (s.passiveIncome !== 0) {
    cashParts.push(s.passiveIncome)
    moneyRows.push({ id: 'passive', text: t('tx.recap.passiveIncome', { n: s.passiveIncome }), tone: 'pos' })
  }
  if (s.fixedCost !== 0) {
    cashParts.push(-s.fixedCost)
    moneyRows.push({ id: 'fixed', text: t('tx.recap.fixedCost', { n: s.fixedCost }), tone: 'neg' })
  }
  const actionCash = sumOf(result.applied.map((item) => item.delta.cash ?? 0))
  if (actionCash !== 0) {
    cashParts.push(actionCash)
    moneyRows.push({ id: 'actionCash', text: t('tx.recap.actionCash', { n: signed(actionCash) }), tone: actionCash > 0 ? 'pos' : 'neg' })
  }
  if (eventEffects.cash) {
    cashParts.push(eventEffects.cash)
    moneyRows.push({
      id: 'eventCash',
      text: t('tx.recap.eventCash', { n: signed(eventEffects.cash), title: result.event?.event.title ?? '' }),
      tone: eventEffects.cash > 0 ? 'pos' : 'neg',
    })
  }
  const dueCash = round1(s.dueEffects.cash ?? 0)
  if (dueCash !== 0) {
    cashParts.push(dueCash)
    moneyRows.push({ id: 'dueCash', text: t('tx.recap.dueCash', { n: signed(dueCash) }), tone: dueCash > 0 ? 'pos' : 'neg' })
  }

  // ── 3. 精力 ──
  const energyParts: number[] = []
  const energyRows: RecapRow[] = []
  if (s.energyUsed !== 0) {
    energyParts.push(-s.energyUsed)
    energyRows.push({ id: 'used', text: t('tx.recap.energyUsed', { n: s.energyUsed }), tone: 'neg' })
  }
  // 休息/私人事务的「当场回精」不在恢复里，它是行动的直接产出
  const instantEnergy = sumOf(result.applied.map((item) => Math.max(0, item.delta.energy ?? 0)))
  if (instantEnergy !== 0) {
    energyParts.push(instantEnergy)
    energyRows.push({ id: 'instant', text: t('tx.recap.energyActions', { n: instantEnergy }), tone: 'pos' })
  }
  if (s.energyRecovered !== 0) {
    energyParts.push(s.energyRecovered)
    energyRows.push({
      id: 'recover',
      text: s.restBonus > 0 ? t('tx.recap.energyRecoveredRest', { n: s.energyRecovered, add: s.restBonus }) : t('tx.recap.energyRecovered', { n: s.energyRecovered }),
      tone: 'pos',
    })
  }
  if (eventEffects.energy) {
    energyParts.push(eventEffects.energy)
    energyRows.push({ id: 'eventEnergy', text: t('tx.recap.eventEnergy', { n: signed(eventEffects.energy) }), tone: eventEffects.energy > 0 ? 'pos' : 'neg' })
  }

  // ── 4. 订单与事件 ──
  const orderRows: RecapRow[] = result.orders.map((mutation, index) => ({
    id: `ord-${index}`,
    text: t(mutation.reason?.key ?? 'tx.order.progress', resolveParams(mutation.reason?.params, ['rep', 'cash'])),
    tone: mutation.kind === 'completed' || mutation.kind === 'offered' ? 'pos' : mutation.kind === 'progress' ? undefined : 'warn',
  }))
  for (const [index, error] of result.staffErrors.entries()) {
    orderRows.push({
      id: `staff-err-${index}`,
      text: t('tx.settle.staffError', { dept: t(pack.staff.find((dept) => dept.id === error.dept)?.nameKey ?? 'tx.staff.title') }),
      tone: 'warn',
    })
  }
  if (result.event) {
    orderRows.unshift({
      id: 'event',
      text: t('tx.recap.eventLine', {
        title: result.event.event.title,
        choice: result.event.event.choices[result.event.choiceIndex]?.text ?? '',
      }),
      chips: chipsOf(result.event.appliedEffects, ['cash', 'energy']),
      tone: 'muted',
    })
  }

  // ── 5. 被动与日常（含对不上账的余量） ──
  const itemized: Record<ResourceKey, number> = {
    cash: sumOf(cashParts),
    energy: sumOf(energyParts),
    traffic: round1(
      sumOf(result.applied.map((item) => item.delta.traffic ?? 0)) +
        s.staffTraffic +
        s.trafficDecay +
        (s.orderEffects.traffic ?? 0) +
        (eventEffects.traffic ?? 0) +
        (s.dueEffects.traffic ?? 0),
    ),
    knowledge: round1(
      sumOf(result.applied.map((item) => item.delta.knowledge ?? 0)) +
        s.staffKnowledge +
        s.knowledgeDecay +
        (s.orderEffects.knowledge ?? 0) +
        (eventEffects.knowledge ?? 0) +
        (s.dueEffects.knowledge ?? 0),
    ),
    reputation: round1(
      sumOf(result.applied.map((item) => item.delta.reputation ?? 0)) +
        (s.orderEffects.reputation ?? 0) +
        (eventEffects.reputation ?? 0) +
        (s.dueEffects.reputation ?? 0),
    ),
    compliance: round1(
      sumOf(result.applied.map((item) => item.delta.compliance ?? 0)) +
        s.complianceDrift +
        (eventEffects.compliance ?? 0) +
        (s.dueEffects.compliance ?? 0),
    ),
  }
  const residual: EventEffects = {}
  for (const key of RES_ORDER) {
    const rest = round1((result.resourceDelta[key] ?? 0) - itemized[key])
    if (rest !== 0) residual[key] = rest
  }

  // 精力对不上账基本都是「上限截断」：躺平回满还在掉的那部分要说明白
  const energyRest = residual.energy
  if (energyRest !== undefined) {
    delete residual.energy
    const atCap = state.res.energy >= energyCap(state.flags.includes('fatigued')) - 0.5
    energyRows.push({
      id: 'energyRest',
      text: atCap ? t('tx.recap.overflow', { n: round1(Math.abs(energyRest)) }) : t('tx.recap.otherEnergy', { n: signed(energyRest) }),
      tone: 'muted',
    })
  }

  const passiveRows: RecapRow[] = []
  if (s.staffTraffic !== 0 || s.staffKnowledge !== 0) {
    passiveRows.push({ id: 'staff', text: t('tx.recap.staffPassive'), chips: chipsOf({ traffic: s.staffTraffic, knowledge: s.staffKnowledge }, []) })
  }
  if (Object.keys(s.orderEffects).length > 0) {
    passiveRows.push({ id: 'word', text: t('tx.recap.orderEffects'), chips: chipsOf(s.orderEffects, ['cash']) })
  }
  if (s.trafficDecay !== 0 || s.knowledgeDecay !== 0) {
    passiveRows.push({ id: 'decay', text: t('tx.recap.decay'), chips: chipsOf({ traffic: s.trafficDecay, knowledge: s.knowledgeDecay }, []) })
  }
  if (s.complianceDrift !== 0) {
    passiveRows.push({ id: 'complianceDrift', text: t('tx.recap.complianceDrift'), chips: chipsOf({ compliance: s.complianceDrift }, []) })
  }
  if (s.dueNotes.length > 0) {
    passiveRows.push({
      id: 'due',
      text: t('tx.recap.due', { notes: s.dueNotes.map((key) => t(key)).join('、') }),
      chips: chipsOf(s.dueEffects, ['cash']),
      tone: 'muted',
    })
  }
  if (Object.keys(residual).length > 0) {
    passiveRows.push({ id: 'residual', text: t('tx.recap.residual'), chips: chipsOf(residual, []), tone: 'muted' })
  }

  const sections: RecapSection[] = [
    { titleKey: 'tx.recap.time', rows: actionRows },
    { titleKey: 'tx.recap.money', rows: moneyRows },
    { titleKey: 'tx.recap.energy', rows: energyRows },
  ]
  if (orderRows.length > 0) sections.push({ titleKey: 'tx.recap.orders', rows: orderRows })
  if (passiveRows.length > 0) sections.push({ titleKey: 'tx.recap.passive', rows: passiveRows })

  const warnings: { id: string; text: string }[] = []
  if (result.flags.lateNight) {
    warnings.push({
      id: 'night',
      text: t('tx.recap.night', { mult: BALANCE.energy.nightCostMult, n: BALANCE.energy.nightNextDayPenalty }),
    })
  }
  if (result.flags.reducedOutput) {
    warnings.push({ id: 'low', text: t('tx.recap.lowEnergy', { n: BALANCE.energy.lowThreshold, mult: BALANCE.energy.lowOutputMult }) })
  }
  if (state.streak.negativeEnergy >= 2) {
    warnings.push({ id: 'overdraft', text: t('tx.recap.overdraft', { n: state.streak.negativeEnergy }) })
  }
  if (state.timers.bedDays > 0) {
    warnings.push({ id: 'bed', text: t('tx.recap.bed', { n: state.timers.bedDays }) })
  }
  if (state.timers.restDays > 0) {
    warnings.push({ id: 'rest', text: t('tx.recap.restLeft', { n: state.timers.restDays }) })
  }

  // 异常归因（迭代 P1-6）：红字不只是变红，要告诉玩家「发生了什么、为什么、怎么办」
  const used = Math.round(result.settlement.energyUsed * 10) / 10
  const rec = Math.round(result.settlement.energyRecovered * 10) / 10
  const cashDelta = round1(result.resourceDelta.cash ?? 0)
  const diagnosis: { id: string; text: string }[] = []
  if (used + rec > 0 && rec - used < 0) {
    diagnosis.push({ id: 'energyNegative', text: t('tx.diag.energyNegative', { used, rec }) })
  }
  if (cashDelta <= -300) {
    diagnosis.push({ id: 'cashDrop', text: t('tx.diag.cashDrop', { n: Math.abs(cashDelta) }) })
  }
  if (state.res.compliance < 45) {
    diagnosis.push({ id: 'complianceLow', text: t('tx.diag.complianceLow', { n: Math.round(state.res.compliance) }) })
  }
  if (state.res.energy < 25) {
    diagnosis.push({ id: 'energyLow', text: t('tx.diag.energyLow', { n: Math.round(state.res.energy) }) })
  }
  const activeOrders = state.orders.filter((order) => order.status === 'active').length
  if (activeOrders === 0 && state.orders.every((order) => order.status !== 'offered')) {
    diagnosis.push({ id: 'noOrder', text: t('tx.diag.noOrder') })
  }

  return {
    day: result.day,
    stage: state.stage,
    totals: RES_ORDER.filter((key) => (result.resourceDelta[key] ?? 0) !== 0).map((key) => {
      const value = round1(result.resourceDelta[key] ?? 0)
      return { key, value, display: signed(value) }
    }),
    sections,
    warnings,
    keyChanges: (RES_ORDER as ResourceKey[])
      .map((key) => ({ key, value: round1(result.resourceDelta[key] ?? 0) }))
      .filter((item) => item.value !== 0)
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
      .slice(0, 3)
      .map((item) => ({ key: item.key, value: item.value, label: `${t(`tx.res.${item.key}`)} ${signed(item.value)}` })),
    diagnosis,
    status: state.flags.map((flag) => ({ flag, labelKey: FLAG_LABEL[flag] })),
    nextDay: state.day,
  }
}
