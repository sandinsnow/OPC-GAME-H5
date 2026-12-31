import { BALANCE } from './balance'
import { applyChoice, drawEvent, imbalanceScore, previewHints } from './eventEngine'
import {
  bankruptAt,
  clamp,
  clampResource,
  contentKnowledgeMult,
  dayEnergyNet,
  deliveryProgress,
  energyCap,
  energyStateMult,
  epCostOf,
  learnExpMult,
  livingCost,
  orderChanceCount,
  priceCoef,
  qualityScore,
  recoverAmount,
  staffErrorChance,
  staffQualityCap,
  trafficDecayed,
} from './formulas'
import { computeMods, findOrder, RES_KEYS, skillsOf, staffDaysRun } from './gameState'
import { goalProgress, stageLength } from './goalEngine'
import { createRng, type Rng } from './rng'
import { skillLevel } from './modifiers'
import type {
  ActionCard,
  ActionPlan,
  AppliedAction,
  ContentPack,
  DailyRecord,
  EventEffects,
  GameState,
  GameEvent,
  Order,
  OrderMutation,
  ResolvedEvent,
  ResourceKey,
  Resources,
  Settlement,
  StatusFlag,
  TurnOutcome,
  TurnOutcomeBundle,
  TurnResult,
} from './types'

/**
 * 回合结算（docs/04 §3）。六步顺序即语义，任何改动都要跑 tests/simEngine.test.ts 的快照。
 * 纯函数：随机一律来自 state.rng，时间一律由调用方注入 → 重放可复现（ADR-007）。
 */
/** 产出会随精力打折的行动（formulas.energyStateMult 的实际调用点） */
const ENERGY_SENSITIVE = new Set(['deliver', 'content', 'learn'])

/** 本日净变化：只保留非零项，供结算面板做与 HUD 一致的合计 */
function netDelta(before: GameState['res'], after: GameState['res']): Partial<GameState['res']> {
  const out: Partial<GameState['res']> = {}
  for (const key of RES_KEYS) {
    const value = round1(after[key] - before[key])
    if (value !== 0) out[key] = value
  }
  return out
}

const round1 = (value: number): number => Math.round(value * 10) / 10

const EFFECT_KEYS: ResourceKey[] = ['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance']

function addEffects(target: EventEffects, source: EventEffects): void {
  for (const key of EFFECT_KEYS) {
    const value = source[key]
    if (!value) continue
    target[key] = round1((target[key] ?? 0) + value)
  }
}

function orderNameKey(pack: ContentPack, specId: string): string {
  return pack.orders.find((item) => item.id === specId)?.nameKey ?? 'tx.order.small'
}

export function resolveTurn(inputState: GameState, pack: ContentPack): TurnOutcomeBundle {
  if (inputState.phase === 'awaitEvent') throw new Error('事件未处理，不能再次结算')
  const rng = createRng(inputState.rng)
  const s = clone(inputState)
  const mods = computeMods(s, pack)
  const skills = skillsOf(s, pack)
  const fatigued = s.flags.includes('fatigued')
  const cap = energyCap(fatigued)
  const shaky = s.flags.includes('shakyFoundation')

  const orders: OrderMutation[] = []
  const orderEffects: EventEffects = {}
  const staffErrors: { dept: string }[] = []
  let income = 0
  let energyUsed = 0
  let restUsed = false
  let hitZero = false
  let nightProduce = false
  let reducedOutput = false
  const bedridden = s.timers.bedDays > 0

  // ── S1 + S2：行动执行（按 slot 顺序）──
  const applied: AppliedAction[] = []
  s.slots.forEach((plan, slot) => {
    if (plan === null) return
    if (bedridden) {
      applied.push(skipped(plan, slot, 'bedridden', 'tx.action.skippedBed'))
      return
    }
    const card = pack.actions.find((item) => item.id === plan.cardId)
    if (!card) throw new Error(`未知行动 ${plan.cardId}`)
    const cost = epCostOf(card.epCost, slot, mods, epAddFor(card.id, mods))
    if (s.res.energy < cost) {
      applied.push(skipped(plan, slot, 'insufficientEnergy', 'tx.hud.insufficientEnergy'))
      return
    }
    s.res.energy = clamp(0, cap, s.res.energy - cost)
    energyUsed += cost
    if (s.res.energy <= 0) hitZero = true
    if (ENERGY_SENSITIVE.has(card.id) && s.res.energy < BALANCE.energy.lowThreshold) reducedOutput = true
    if (slot === 2 && card.kind === 'produce') nightProduce = true

    const out = runCard(card, plan, slot, { s, pack, mods, skills, rng, cap, shaky, orders })
    if (out.skipped) {
      s.res.energy = clamp(0, cap, s.res.energy + cost)
      energyUsed -= cost
      if (slot === 2 && card.kind === 'produce') nightProduce = false
      applied.push({
        slot: slot as 0 | 1 | 2,
        cardId: card.id,
        epCost: 0,
        ok: false,
        skippedReason: out.skipped,
        summary: { key: out.reasonKey ?? 'tx.action.needOrder' },
        delta: {},
      })
      return
    }
    if (card.id === 'rest') restUsed = true
    income += out.income ?? 0
    if (out.effects) addEffects(orderEffects, out.effects)
    applied.push({
      slot: slot as 0 | 1 | 2,
      cardId: card.id,
      epCost: cost,
      ok: true,
      summary: out.summary,
      delta: out.delta,
      orderId: out.orderId,
      quality: out.quality,
    })
  })

  if (nightProduce) {
    s.streak.lateNights += 1
    s.stats.nightWork += 1
  } else {
    s.streak.lateNights = 0
  }

  // ── S3：每日收支 ──
  const upkeepRaw =
    s.tools.reduce((sum, id) => sum + (pack.tools.find((tool) => tool.id === id)?.monthlyCost ?? 0) / 30, 0) +
    s.staff.reduce((sum, dept) => sum + (pack.staff.find((item) => item.id === dept.dept)?.upkeepPerDay ?? 0), 0)
  const opsCut = s.staff.some((dept) => pack.staff.find((item) => item.id === dept.dept)?.passive === 'costCut')
    ? 1 - BALANCE.staff.upkeepCostCut
    : 1
  const fixedCost = Math.round(livingCost(mods) + upkeepRaw * mods.upkeepMult * opsCut)
  const passiveIncome = Math.round(mods.passiveIncomePerDay)
  s.res.cash = Math.round(s.res.cash + passiveIncome - fixedCost)

  // ── S4：被动结算 ──
  let staffIncome = 0
  let staffTraffic = 0
  let staffKnowledge = 0
  for (const dept of s.staff) {
    const spec = pack.staff.find((item) => item.id === dept.dept)
    if (!spec) continue
    const quality = staffQuality(s, mods, spec.linkedSkill, rng)
    dept.quality = quality
    if (rng.chance(staffErrorChance(quality))) {
      staffErrors.push({ dept: spec.id })
      s.res.reputation = clampResource('reputation', s.res.reputation - BALANCE.staff.errorReputationHit, 100)
      addEffects(orderEffects, { reputation: -BALANCE.staff.errorReputationHit })
      continue
    }
    const strength = quality / 60
    if (spec.passive === 'delivery') {
      const order = s.orders.find((item) => item.status === 'active')
      if (order) {
        order.workDone += rndRange(BALANCE.staff.passiveDeliveryRange, rng) * strength
        const settle = settleOrder(order, s, mods, rng, pack)
        if (settle) {
          income += settle.income
          staffIncome += settle.income
          orders.push(...settle.mutations)
          addEffects(orderEffects, settle.effects)
        }
      }
    } else if (spec.passive === 'traffic') {
      staffTraffic = rndRange(BALANCE.staff.passiveTrafficRange, rng) * strength
      staffKnowledge = rndRange(BALANCE.staff.passiveKnowledgeRange, rng) * strength
      s.res.traffic += staffTraffic
      s.res.knowledge = clamp(0, 100, s.res.knowledge + staffKnowledge)
    }
  }

  const trafficBefore = s.res.traffic
  s.res.traffic = Math.max(0, trafficDecayed(s.res.traffic, mods))
  const trafficDecay = round1(s.res.traffic - trafficBefore)
  const knowledgeBefore = s.res.knowledge
  s.res.knowledge = clamp(0, 100, s.res.knowledge - BALANCE.actions.knowledgeDecayPerDay)
  const knowledgeDecay = round1(s.res.knowledge - knowledgeBefore)
  const complianceBefore = s.res.compliance
  s.res.compliance = clamp(0, 100, s.res.compliance + mods.compliancePerDay)
  const complianceDrift = round1(s.res.compliance - complianceBefore)

  // 报价的 deadlineDay 在 offered 状态下表示「报价有效期」，接单后改为「交付截止日」
  for (const order of s.orders) {
    if (order.status === 'offered' && s.day >= order.deadlineDay) {
      s.orders = s.orders.filter((item) => item.id !== order.id)
      orders.push({
        orderId: order.id,
        kind: 'expired',
        reason: { key: 'tx.order.offerExpired', params: { name: orderNameKey(pack, order.specId) } },
      })
      continue
    }
    if (order.status === 'active' && s.day >= order.deadlineDay) {
      order.status = 'lost'
      // 逾期惩罚与完成度挂钩：干得越多，损失越小（不是固定一刀切）
      const ratio = Math.min(1, order.workDone / order.workTotal)
      const hit = Math.round(BALANCE.market.overdueRepPenalty * (1 - ratio * 0.7))
      s.res.reputation = clampResource('reputation', s.res.reputation - hit, 100)
      addEffects(orderEffects, { reputation: -hit })
      orders.push({
        orderId: order.id,
        kind: 'overdue',
        reason: { key: 'tx.order.overdue', params: { name: orderNameKey(pack, order.specId), rep: -hit } },
      })
    }
  }

  // 到期效果（事件留下的「延后结算」，docs/02 §5.3）
  const stillPending: GameState['effects'] = []
  const dueEffects: EventEffects = {}
  const dueNotes: string[] = []
  for (const pending of s.effects) {
    if (pending.dueDay > s.day) {
      stillPending.push(pending)
      continue
    }
    const before = s.res.cash
    for (const [key, value] of Object.entries(pending.effects)) {
      const resourceKey = key as keyof GameState['res']
      s.res[resourceKey] = clampResource(resourceKey, s.res[resourceKey] + (value ?? 0), energyCap(fatigued))
    }
    addEffects(dueEffects, { ...pending.effects, cash: Math.round(s.res.cash - before) })
    dueNotes.push(pending.noteKey)
  }
  s.effects = stillPending

  // 新订单机会
  const offerSlots = Math.max(
    0,
    BALANCE.market.offeredOrdersMax - s.orders.filter((order) => order.status === 'offered').length,
  )
  const chances = Math.min(offerSlots, orderChanceCount(s.res.traffic, mods))
  for (let i = 0; i < chances; i++) {
    if (!rng.chance(BALANCE.market.offerChance)) continue
    const order = makeOffer(s, pack, mods, rng)
    if (order) {
      s.orders.push(order)
      orders.push({
        orderId: order.id,
        kind: 'offered',
        amount: order.price,
        reason: {
          key: 'tx.order.offerNew',
          params: { name: orderNameKey(pack, order.specId), price: order.price, days: BALANCE.market.offerTtlDays },
        },
      })
    }
  }

  // ── S5：状态机 ──
  const resting = s.timers.restDays > 0
  const restBonus = resting ? BALANCE.stage2.restRecover : 0
  const recovered =
    (bedridden
      ? BALANCE.energy.baseRecover
      : recoverAmount(restUsed, nightProduce) + Math.round(BALANCE.energy.baseRecover * mods.recoverAdd)) + restBonus
  const bedBonus = bedridden ? BALANCE.energy.bedriddenRecoverBonus : 0
  const collapsed = !bedridden && hitZero
  let net = dayEnergyNet(energyUsed, recovered + bedBonus)

  if (bedridden) {
    s.res.energy = clamp(0, cap, s.res.energy + recovered + bedBonus)
    s.timers.bedDays -= 1
  } else if (collapsed) {
    s.res.energy = 0
    net = -energyUsed
  } else {
    s.res.energy = clamp(0, cap, s.res.energy + recovered)
  }

  const fatigue = nextFatigue(s, net)
  s.flags = fatigue.flags
  s.streak = fatigue.streak

  if (collapsed) {
    s.timers.bedDays = BALANCE.energy.bedriddenDays
    s.streak.bedCount += 1
    if (!s.flags.includes('bedridden')) s.flags = [...s.flags, 'bedridden']
  }
  if (s.timers.shakyDays > 0) {
    s.timers.shakyDays -= 1
    if (s.timers.shakyDays === 0) s.flags = s.flags.filter((flag) => flag !== 'shakyFoundation')
  }
  if (s.timers.privateBuffer > 0) s.timers.privateBuffer -= 1
  if (s.timers.restDays > 0) s.timers.restDays -= 1
  if (s.timers.bedDays <= 0 && s.flags.includes('bedridden')) {
    s.flags = s.flags.filter((flag) => flag !== 'bedridden')
  }

  s.rng = rng.export()

  // ── S6：事件与关卡 ──
  const outcome: TurnOutcome = terminalOutcome(s, mods)
  const result: TurnResult = {
    day: s.day,
    applied,
    settlement: {
      income,
      fixedCost,
      passiveIncome,
      energyRecovered: recovered,
      energyUsed,
      staffIncome,
      staffTraffic: round1(staffTraffic),
      staffKnowledge: round1(staffKnowledge),
      restBonus,
      trafficDecay,
      knowledgeDecay,
      complianceDrift,
      orderEffects: { ...orderEffects },
      dueEffects: { ...dueEffects },
      dueNotes,
    },
    orders,
    goalProgress: goalProgress(s, pack),
    statusChanged: s.flags,
    staffErrors,
    resourceDelta: netDelta(inputState.res, s.res),
    flags: { reducedOutput, lateNight: nightProduce },
    outcome,
  }

  if (outcome.kind !== 'continue') {
    return { result: { ...result, outcome }, state: finish(s) }
  }

  // 卧床与关间休整都不接随机事件（docs/02 §4.3）
  const drawn = bedridden || resting ? null : drawEvent({ state: s, pack, rng, day: s.day })
  if (drawn) {
    s.rng = rng.export()
    s.phase = 'awaitEvent'
    s.pendingEvent = { event: drawn.event, preview: previewHints(drawn.event) }
    s.streak.quietDays = 0
    // 连锁事件被抽中即兑现，清空在途槽（迭代 P1-2）
    if (s.timers.followUp && drawn.event.id === s.timers.followUp.eventId) {
      s.timers = { ...s.timers, followUp: null }
    }
    return { result: { ...result, event: undefined }, state: s }
  }

  s.streak.quietDays += 1
  const finalized = finalizeDay(s, pack, rng, { income, cost: fixedCost })
  return { result: { ...result, outcome: finalized.resultOutcome ?? outcome }, state: finalized.state }
}

/**
 * 事件是本日的一部分：把「结束本日」的明细与事件后果并成一份完整账。
 * 两份结果都由 core 算出，这里只做相加，UI 与测试共用同一条路径。
 */
export function mergeEventIntoDay(day: TurnResult, event: TurnResult): TurnResult {
  const delta: Partial<Resources> = { ...day.resourceDelta }
  for (const key of RES_KEYS) {
    const value = round1((delta[key] ?? 0) + (event.resourceDelta[key] ?? 0))
    if (value === 0) delete delta[key]
    else delta[key] = value
  }
  return {
    ...day,
    event: event.event,
    resourceDelta: delta,
    goalProgress: event.goalProgress,
    statusChanged: event.statusChanged,
    outcome: event.outcome,
  }
}

/** 玩家选定事件选项后完成本日（docs/04 §5：抽取与选择是两个动作） */
export function resolveEventChoice(state: GameState, choiceIndex: number, pack: ContentPack): TurnOutcomeBundle {
  const pending = state.pendingEvent
  if (!pending) throw new Error('没有待处理事件')
  const rng = createRng(state.rng)
  const applied = applyChoice(state, pending.event, choiceIndex, rng)
  const resolved: ResolvedEvent = { ...applied.resolved, source: 'preset' }
  // 连锁后续（迭代 P1-2）：所选选项带 chain 时，往 timers 挂上到日子强制触发的事件；
  // 单槽覆盖式——玩家在同一天只会有一个事件，后选覆盖先选。
  const chain = pending.event.choices[choiceIndex]?.chain
  const timers =
    chain !== undefined
      ? { ...applied.state.timers, followUp: { eventId: chain.eventId, dueDay: state.day + chain.delayDays } }
      : applied.state.timers
  const withEvent: GameState = {
    ...applied.state,
    timers,
    rng: rng.export(),
    phase: 'planning',
    pendingEvent: undefined,
  }
  const finalized = finalizeDay({ ...withEvent, eventState: applied.state.eventState }, pack, rng, {
    income: 0,
    cost: 0,
    event: resolved,
  })
  return {
    result: {
      day: state.day,
      applied: [],
      settlement: emptySettlement(),
      orders: [],
      goalProgress: goalProgress(finalized.state, pack),
      statusChanged: finalized.state.flags,
      staffErrors: [],
      resourceDelta: netDelta(state.res, finalized.state.res),
      flags: { reducedOutput: false, lateNight: false },
      event: resolved,
      outcome: finalized.resultOutcome ?? { kind: 'continue' },
    },
    state: finalized.state,
  }
}

/** 事件回合只带事件本身的变化，行动明细沿用「结束本日」那份 */
function emptySettlement(): Settlement {
  return {
    income: 0,
    fixedCost: 0,
    passiveIncome: 0,
    energyRecovered: 0,
    energyUsed: 0,
    staffIncome: 0,
    staffTraffic: 0,
    staffKnowledge: 0,
    restBonus: 0,
    trafficDecay: 0,
    knowledgeDecay: 0,
    complianceDrift: 0,
    orderEffects: {},
    dueEffects: {},
    dueNotes: [],
  }
}

function finalizeDay(
  state: GameState,
  pack: ContentPack,
  rng: Rng,
  ctx: { income: number; cost: number; event?: ResolvedEvent },
): { state: GameState; resultOutcome?: TurnOutcome } {
  const record: DailyRecord = {
    day: state.day,
    stage: state.stage,
    slots: state.slots,
    event: ctx.event
      ? { eventId: ctx.event.event.id, choiceIndex: ctx.event.choiceIndex, source: ctx.event.source }
      : undefined,
    snapshot: { ...state.res },
    income: ctx.income,
    cost: ctx.cost,
    flags: state.flags,
  }
  const history = [...state.history, record]
  let next: GameState = { ...state, history, slots: [null, null, null] }

  const mods = computeMods(next, pack)
  const terminal = terminalOutcome(next, mods)
  if (terminal.kind === 'bankrupt' || terminal.kind === 'healthCollapse') {
    return { state: { ...next, phase: 'ended', endingId: undefined }, resultOutcome: terminal }
  }

  const length = stageLength(next, pack)
  if (next.day >= length) {
    const done = goalProgress(next, pack).mainDone
    const total = goalProgress(next, pack).mainTotal
    if (next.stage >= BALANCE.maxStage || done <= 1 || total === 0) {
      const ending = endingIdOf(next, pack)
      return { state: { ...next, day: next.day + 1, phase: 'ended', endingId: ending }, resultOutcome: { kind: 'gameEnd', endingId: ending } }
    }
    return {
      state: { ...next, day: next.day + 1, phase: 'planning' },
      resultOutcome: { kind: 'stageEnd', stage: next.stage, mainDone: done },
    }
  }

  next = { ...next, day: next.day + 1 }
  return { state: next, resultOutcome: { kind: 'continue' } }
}

// ── 行动实现 ────────────────────────────────────────────────────────
interface CardCtx {
  s: GameState
  pack: ContentPack
  mods: ReturnType<typeof computeMods>
  skills: ReturnType<typeof skillsOf>
  rng: Rng
  cap: number
  shaky: boolean
  orders: OrderMutation[]
}

type CardOutcome =
  | { skipped: NonNullable<AppliedAction['skippedReason']>; reasonKey?: string }
  | { skipped?: undefined; summary: { key: string; params?: Record<string, string | number> }; delta: Record<string, number>; income?: number; orderId?: string; quality?: number; effects?: EventEffects }

function runCard(card: ActionCard, plan: ActionPlan, slot: number, ctx: CardCtx): CardOutcome {
  const { s, pack, mods, skills, rng, cap, orders } = ctx
  switch (card.id) {
    case 'deliver': {
      const order = findOrder(s, plan.orderId) ?? s.orders.find((item) => item.status === 'active')
      if (!order || order.status !== 'active') return { skipped: 'noTarget', reasonKey: 'tx.action.needOrder' }
      const before = order.workDone
      const progress = deliveryProgress({ skillAdd: skills.delivery, mods, energy: s.res.energy, shaky: ctx.shaky })
      order.workDone += progress
      const settle = settleOrder(order, s, mods, rng, pack)
      const quality = settle?.quality
      if (settle) orders.push(...settle.mutations)
      if (order.status === 'active' && order.workDone > before) {
        orders.push({
          orderId: order.id,
          kind: 'progress',
          reason: {
            key: 'tx.order.progressLine',
            params: { name: orderNameKey(pack, order.specId), done: Math.round(order.workDone), total: order.workTotal },
          },
        })
      }
      return {
        summary: { key: 'tx.recapAct.deliver', params: { progress: Math.round(progress) } },
        delta: { energy: -(card.epCost + epAddFor(card.id, mods)) },
        income: settle?.income ?? 0,
        orderId: order.id,
        quality,
        effects: settle?.effects,
      }
    }
    case 'content': {
      const gain =
        BALANCE.actions.content.traffic *
        (1 + skills.content) *
        mods.contentTrafficMult *
        contentKnowledgeMult(s.res.knowledge) *
        energyStateMult(s.res.energy) *
        (ctx.shaky ? BALANCE.stage2.shakyMult : 1)
      s.res.traffic += gain
      s.res.knowledge = clamp(0, 100, s.res.knowledge + BALANCE.actions.content.knowledge)
      return {
        summary: { key: 'tx.recapAct.content', params: { traffic: Math.round(gain) } },
        delta: { traffic: gain, knowledge: BALANCE.actions.content.knowledge },
      }
    }
    case 'learn': {
      const spec = pack.skills.find((item) => item.id === plan.skillId) ?? cheapestSkill(s, pack)
      if (!spec) return { skipped: 'noTarget' }
      const current = s.skills[spec.id] ?? { level: 0, exp: 0 }
      if (current.level >= BALANCE.skill.maxLevel) return { skipped: 'stageCap', reasonKey: 'tx.skill.max' }
      const known = Object.keys(s.skills).length
      if (known >= BALANCE.skill.learnPerStage && current.exp === 0 && current.level === 0) {
        return { skipped: 'stageCap', reasonKey: 'tx.skill.stageCap' }
      }
      if (s.res.cash < spec.learnCostCash) return { skipped: 'insufficientCash', reasonKey: 'tx.err.cash' }
      s.res.cash -= spec.learnCostCash
      const exp = BALANCE.actions.learn.exp * learnExpMult(s.res.knowledge) * energyStateMult(s.res.energy)
      let level = current.level
      let remaining = current.exp + exp
      while (remaining >= BALANCE.skill.expPerLevel && level < BALANCE.skill.maxLevel) {
        remaining -= BALANCE.skill.expPerLevel
        level += 1
      }
      s.skills = { ...s.skills, [spec.id]: { level, exp: remaining } }
      s.res.knowledge = clamp(0, 100, s.res.knowledge + BALANCE.actions.learn.knowledge)
      return {
        summary: { key: 'tx.recapAct.learn', params: { exp: Math.round(exp), cost: spec.learnCostCash } },
        delta: { knowledge: BALANCE.actions.learn.knowledge, cash: -spec.learnCostCash },
      }
    }
    case 'network': {
      const rep = BALANCE.actions.network.reputation + mods.networkRepAdd
      s.res.reputation = clampResource('reputation', s.res.reputation + rep, 100)
      s.res.traffic += BALANCE.actions.network.traffic
      return { summary: { key: 'tx.recapAct.network', params: { rep } }, delta: { reputation: rep, traffic: BALANCE.actions.network.traffic } }
    }
    case 'buildStaff': {
      const spec = pack.staff.find((item) => item.id === (plan.deptId ?? '')) ?? pack.staff.find((item) => !s.staff.some((built) => built.dept === item.id))
      if (!spec) return { skipped: 'noTarget' }
      if (s.res.cash < spec.buildCost) return { skipped: 'insufficientCash', reasonKey: 'tx.err.cash' }
      s.res.cash -= spec.buildCost
      s.staff.push({ dept: spec.id, startedDay: s.day, quality: staffQuality(s, mods, spec.linkedSkill, rng) })
      return { summary: { key: 'tx.recapAct.buildStaff', params: { cost: spec.buildCost } }, delta: { cash: -spec.buildCost } }
    }
    case 'rest': {
      s.res.energy = clamp(0, cap, s.res.energy + BALANCE.energy.restInstant)
      return { summary: { key: 'tx.recapAct.rest', params: { n: BALANCE.energy.restInstant, recover: BALANCE.energy.restDayRecover } }, delta: { energy: BALANCE.energy.restInstant } }
    }
    case 'explore': {
      const roll = rng.next()
      if (roll < 0.18) {
        s.res.traffic += 15
        s.res.knowledge = clamp(0, 100, s.res.knowledge + 2)
        s.res.cash += 200
        return { summary: { key: 'tx.settle.newOrder', params: { name: 'tx.order.small' } }, delta: { traffic: 15, knowledge: 2, cash: 200 } }
      }
      if (roll < 0.35) {
        s.res.traffic += 6
        s.res.knowledge = clamp(0, 100, s.res.knowledge + 1)
        return { summary: { key: 'tx.recapAct.explore' }, delta: { traffic: 6, knowledge: 1 } }
      }
      s.res.traffic += 2
      return { summary: { key: 'tx.recapAct.explore' }, delta: { traffic: 2 } }
    }
    case 'private': {
      s.res.energy = clamp(0, cap, s.res.energy + 6)
      s.timers.privateBuffer = 3
      return { summary: { key: 'tx.recapAct.private' }, delta: { energy: 6 } }
    }
    case 'admin': {
      const cost = BALANCE.actions.admin.cash
      s.res.cash += cost
      s.res.compliance = clamp(0, 100, s.res.compliance + BALANCE.actions.admin.compliance)
      s.res.knowledge = clamp(0, 100, s.res.knowledge + BALANCE.actions.admin.knowledge)
      return {
        summary: { key: 'tx.recapAct.admin', params: { cost: -cost } },
        delta: { compliance: BALANCE.actions.admin.compliance, knowledge: BALANCE.actions.admin.knowledge, cash: cost },
      }
    }
    default:
      return { skipped: 'noTarget' }
  }
}

// ── 订单 ────────────────────────────────────────────────────────────
function settleOrder(
  order: Order,
  s: GameState,
  mods: ReturnType<typeof computeMods>,
  rng: Rng,
  pack: ContentPack,
): { income: number; quality: number; mutations: OrderMutation[]; effects: EventEffects } | null {
  if (order.status !== 'active' || order.workDone < order.workTotal) return null
  const skill = skillLevel(s.skills, 'sk_code')
  const quality = qualityScore({
    skillLevel: skill,
    toolQualityAdd: mods.qualityAdd,
    staffQualityAdd: averageStaffQuality(s),
    knowledge: s.res.knowledge,
    energy: s.res.energy,
    fatigued: s.flags.includes('fatigued'),
    shaky: s.flags.includes('shakyFoundation'),
    noise: rng.next() * 2 - 1,
  })
  const expected = order.expectedQuality + mods.expectedQualityAdd
  const name = orderNameKey(pack, order.specId)
  const mutations: OrderMutation[] = []
  const effects: EventEffects = {}
  let income = 0

  if (quality >= expected) {
    income = Math.round(order.price - order.prepaid)
    order.status = 'completed'
    s.res.cash += income
    s.stats.totalIncome += order.price
    s.stats.deliveriesPaid += 1
    // 信誉按「活有多难」为主、按「干得多漂亮」为辅：大单涨得比小单快
    const margin = quality - expected
    const tier = Math.max(0, pack.orders.findIndex((item) => item.id === order.specId))
    const gain = clamp(
      BALANCE.market.repGainMin,
      BALANCE.market.repGainMax,
      BALANCE.market.repGainMin +
        tier * BALANCE.market.repTierBonus +
        Math.floor(margin / BALANCE.market.repMarginDiv),
    )
    s.res.reputation = clampResource('reputation', s.res.reputation + gain, 100)
    s.res.traffic = Math.max(0, s.res.traffic + BALANCE.market.wordOfMouthTraffic)
    s.res.knowledge = clamp(0, 100, s.res.knowledge + BALANCE.actions.deliveryKnowledgeBonus)
    addEffects(effects, {
      reputation: gain,
      traffic: BALANCE.market.wordOfMouthTraffic,
      knowledge: BALANCE.actions.deliveryKnowledgeBonus,
    })
    mutations.push({
      orderId: order.id,
      kind: 'completed',
      amount: income,
      reason: { key: 'tx.order.completed', params: { name, q: Math.round(quality), expect: Math.round(expected), rep: gain } },
    })
  } else if (quality >= expected - BALANCE.quality.reworkQGate && order.reworks < 2) {
    order.reworks += 1
    order.workDone = order.workTotal - BALANCE.delivery.progressPerAction
    s.stats.reworkTotal += 1
    s.res.reputation = clampResource('reputation', s.res.reputation - BALANCE.market.reworkRepPenalty, 100)
    addEffects(effects, { reputation: -BALANCE.market.reworkRepPenalty })
    mutations.push({
      orderId: order.id,
      kind: 'rework',
      reason: { key: 'tx.order.rework', params: { name, q: Math.round(quality), expect: Math.round(expected), rep: -BALANCE.market.reworkRepPenalty } },
    })
  } else {
    income = Math.round((order.price - order.prepaid) * BALANCE.market.grudgingPayRate)
    order.status = 'completed'
    s.res.cash += income
    s.stats.totalIncome += income
    s.stats.deliveriesPaid += 1
    const hit = BALANCE.market.grudgingRepMin + rng.int(BALANCE.market.grudgingRepNoise)
    s.res.reputation = clampResource('reputation', s.res.reputation - hit, 100)
    addEffects(effects, { reputation: -hit })
    mutations.push({
      orderId: order.id,
      kind: 'lost',
      amount: income,
      reason: {
        key: 'tx.order.grudging',
        params: { name, q: Math.round(quality), expect: Math.round(expected), rep: -hit, cash: income },
      },
    })
  }
  return { income, quality, mutations, effects }
}

function makeOffer(s: GameState, pack: ContentPack, mods: ReturnType<typeof computeMods>, rng: Rng): Order | undefined {
  const specs = pack.orders.filter((spec) => s.res.reputation >= spec.requiresReputation + mods.bigOrderRepReqAdd)
  if (specs.length === 0) return undefined
  // 信誉越高越可能遇到大单，但不是必然
  const weights = specs.map((spec, index) => (index === specs.length - 1 ? 0.25 + s.res.reputation / 400 : 1))
  const picked = weightedPick(weights, rng)
  const spec = picked === -1 ? specs[0]! : specs[picked]!
  const price = Math.round(rng.range(spec.priceMin, spec.priceMax) * priceCoef(s.res.reputation, mods))
  const baseId = `ord_${s.day}_${spec.id.slice(4)}`
  let id = baseId
  for (let suffix = 2; s.orders.some((order) => order.id === id); suffix++) id = `${baseId}_${suffix}`
  return {
    id,
    specId: spec.id,
    clientKey: spec.clientKey,
    price,
    workTotal: spec.work,
    workDone: 0,
    expectedQuality: spec.expectedQuality,
    acceptedDay: 0,
    deadlineDay: s.day + BALANCE.market.offerTtlDays,
    status: 'offered',
    reworks: 0,
    prepaid: 0,
  }
}

export function acceptOrder(state: GameState, orderId: string, prepay: boolean, pack: ContentPack): GameState {
  const order = state.orders.find((item) => item.id === orderId)
  if (!order) throw new Error(`订单不存在 ${orderId}`)
  const spec = pack.orders.find((item) => item.id === order.specId)
  const prepaid = prepay && spec?.allowPrepay ? Math.round(order.price * BALANCE.market.prepayRate) : 0
  return {
    ...state,
    res: {
      ...state.res,
      cash: Math.round(state.res.cash + prepaid),
      traffic: Math.max(0, state.res.traffic - BALANCE.market.trafficPerOrder),
    },
    // 工期从接单当天起算：报价挂在列表里的日子不该算进交付期
    orders: state.orders.map((item) =>
      item.id === orderId
        ? {
            ...item,
            status: 'active' as const,
            acceptedDay: state.day,
            deadlineDay: state.day + (spec?.durationDays ?? item.deadlineDay - item.acceptedDay),
            prepaid,
          }
        : item,
    ),
  }
}

export function declineOrder(state: GameState, orderId: string): GameState {
  return { ...state, orders: state.orders.filter((order) => order.id !== orderId) }
}

// ── 辅助 ────────────────────────────────────────────────────────────
function averageStaffQuality(s: GameState): number {
  if (s.staff.length === 0) return 0
  return s.staff.reduce((sum, dept) => sum + dept.quality, 0) / s.staff.length
}

function staffQuality(
  s: GameState,
  mods: ReturnType<typeof computeMods>,
  linkedSkill: string,
  rng: Rng,
): number {
  const capValue = staffQualityCap(s.res.knowledge)
  const raw =
    BALANCE.staff.qualityBase +
    BALANCE.staff.qualityPerSkill * skillLevel(s.skills, linkedSkill) +
    mods.staffQualityAdd +
    rng.range(BALANCE.staff.qualityNoise[0], BALANCE.staff.qualityNoise[1])
  return clamp(0, capValue, raw)
}

function epAddFor(cardId: string, mods: ReturnType<typeof computeMods>): number {
  switch (cardId) {
    case 'deliver':
      return mods.deliverEpAdd
    case 'content':
      return mods.contentEpAdd
    case 'learn':
      return mods.learnEpAdd
    case 'buildStaff':
      return mods.buildStaffEpAdd
    default:
      return 0
  }
}

function cheapestSkill(s: GameState, pack: ContentPack) {
  return [...pack.skills]
    .filter((spec) => (s.skills[spec.id]?.level ?? 0) < BALANCE.skill.maxLevel)
    .sort((a, b) => (s.skills[a.id]?.level ?? 0) - (s.skills[b.id]?.level ?? 0))[0]
}

function weightedPick(weights: number[], rng: Rng): number {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0)
  let roll = rng.next() * total
  for (let index = 0; index < weights.length; index++) {
    roll -= Math.max(0, weights[index]!)
    if (roll <= 0) return index
  }
  return -1
}

function rndRange(range: readonly [number, number] | readonly number[], rng: Rng): number {
  const min = range[0] ?? 0
  const max = range[1] ?? min
  return min + rng.next() * (max - min)
}

function skipped(plan: ActionPlan, slot: number, reason: NonNullable<AppliedAction['skippedReason']>, key: string): AppliedAction {
  return { slot: slot as 0 | 1 | 2, cardId: plan.cardId, epCost: 0, ok: false, skippedReason: reason, summary: { key }, delta: {} }
}

function nextFatigue(s: GameState, net: number): { flags: StatusFlag[]; streak: GameState['streak'] } {
  let negative = s.streak.negativeEnergy
  let positive = s.streak.positiveEnergy
  let fatigued = s.flags.includes('fatigued')
  if (net < 0) {
    negative += 1
    positive = 0
    if (negative >= BALANCE.energy.fatigueAfterNegativeDays) fatigued = true
  } else {
    negative = 0
    positive += 1
    if (fatigued && positive >= BALANCE.energy.fatigueExitStreak) fatigued = false
  }
  const flags: StatusFlag[] = s.flags.filter((flag) => flag !== 'fatigued')
  if (fatigued) flags.push('fatigued')
  return { flags, streak: { ...s.streak, negativeEnergy: negative, positiveEnergy: positive } }
}

function terminalOutcome(s: GameState, mods: ReturnType<typeof computeMods>): TurnOutcome {
  if (s.res.cash <= bankruptAt(mods)) return { kind: 'bankrupt' }
  if (s.streak.bedCount >= BALANCE.energy.bedCountForCollapse) return { kind: 'healthCollapse' }
  return { kind: 'continue' }
}

function endingIdOf(s: GameState, pack: ContentPack): string {
  const ordered = [...pack.endings].sort((a, b) => a.order - b.order)
  for (const rule of ordered) {
    const hit = rule.requires.every((req) => {
      const value =
        req.metric === 'energy' ? s.res.energy : req.metric === 'fatigueFree' ? (s.flags.includes('fatigued') ? 0 : 1) : metricOf(s, req.metric)
      return req.op === '>=' ? value >= req.target : value <= req.target
    })
    if (hit) return rule.id
  }
  return ordered[ordered.length - 1]!.id
}

function metricOf(s: GameState, metric: string): number {
  switch (metric) {
    case 'totalIncome':
      return s.stats.totalIncome
    case 'deliveriesPaid':
      return s.stats.deliveriesPaid
    case 'staffDays':
      return staffDaysRun(s, s.day)
    default:
      return s.res[metric as keyof GameState['res']] ?? 0
  }
}

function clone(state: GameState): GameState {
  return {
    ...state,
    res: { ...state.res },
    streak: { ...state.streak },
    timers: { ...state.timers },
    stats: { ...state.stats },
    flags: [...state.flags],
    orders: state.orders.map((order) => ({ ...order })),
    staff: state.staff.map((dept) => ({ ...dept })),
    skills: { ...state.skills },
    tools: [...state.tools],
    effects: state.effects.map((item) => ({ ...item })),
    eventState: { usedOnce: [...state.eventState.usedOnce], lastUsedDay: { ...state.eventState.lastUsedDay }, recent: [...state.eventState.recent] },
    slots: [...state.slots],
    history: state.history,
    rng: { ...state.rng },
  }
}

function finish(state: GameState): GameState {
  return { ...state, phase: 'ended' }
}

export type { GameEvent }
