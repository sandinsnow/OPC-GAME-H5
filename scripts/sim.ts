import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadPack } from '../src/content/pack'
import { BALANCE } from '../src/core/balance'
import { applyStageDecision, canDelay, pendingOf, type StageDecision } from '../src/core/flow'
import { createInitialGame, estimateQuality } from '../src/core/gameState'
import { goalProgress, stageLength } from '../src/core/goalEngine'
import { createRng, seedRng, type Rng } from '../src/core/rng'
import { acceptOrder, resolveEventChoice, resolveTurn } from '../src/core/simEngine'
import type { ActionPlan, GameState, StageId, TurnOutcome } from '../src/core/types'

/**
 * 蒙特卡洛平衡回归（docs/02 §9、ADR-014、门禁 G-BAL）。
 * 「反直觉的数字先怀疑量具」——所以量具要薄，策略要像人，终局判定一处收口。
 */
type Strategy = 'aggressive' | 'steady' | 'random'

const pack = loadPack()
const CLASS_IDS = pack.classes.map((item) => item.id)
const STRATEGIES: Strategy[] = ['aggressive', 'steady', 'random']

interface Outcome {
  classId: string
  strategy: Strategy
  days: number
  stageReached: StageId
  stage1Events: number
  endingId: string
  income: number
  deliveries: number
  bankrupt: boolean
  fatigueSeen: boolean
  minEnergy: number
  medianNetEnergy: number
  final: {
    cash: number
    reputation: number
    knowledge: number
    compliance: number
    energy: number
    totalIncome: number
    deliveries: number
    reworks: number
    overdue: number
    badDeals: number
    evRep: number
    repFromAction: number
    repFromOrder: number
    repFromStaff: number
    fatigueFree: number
  }
}

function runGame(classId: string, strategy: Strategy, seed: number): Outcome {
  const cls = pack.classes.find((item) => item.id === classId)!
  const policy = createRng(seedRng(seed ^ 0x5eed))
  const trace = Number(process.env.DEBUG_SEED) === seed
  let state = createInitialGame({ seed, classId, talentId: cls.talents[0]!, nickname: 'sim', pack, now: 0 })

  let stageReached: StageId = 1
  let stage1Events = 0
  let fatigueSeen = false
  let minEnergy = state.res.energy
  const nets: number[] = []
  let overdueCount = 0
  let badDealCount = 0
  let evRepSum = 0
  /** 信誉来源分解：调职业平衡时先看这个，别猜 */
  let repFromAction = 0
  let repFromOrder = 0
  let repFromStaff = 0

  const terminal = (outcome: TurnOutcome): boolean =>
    outcome.kind === 'bankrupt' || outcome.kind === 'healthCollapse' || outcome.kind === 'gameEnd'

  const finish = (outcome: TurnOutcome): Outcome | null => {
    // stageEnd 不是终局，要交给关卡抉择处理
    if (!terminal(outcome) && state.phase !== 'ended') return null
    const endingId =
      outcome.kind === 'bankrupt'
        ? 'terminal_bankrupt'
        : outcome.kind === 'healthCollapse'
          ? 'terminal_health'
          : outcome.kind === 'gameEnd'
            ? outcome.endingId
            : (state.endingId ?? 'unknown')
    return {
      classId,
      strategy,
      days: Math.max(1, state.day - 1),
      stageReached,
      stage1Events,
      endingId,
      income: Math.round(state.stats.totalIncome),
      deliveries: state.stats.deliveriesPaid,
      bankrupt: outcome.kind === 'bankrupt',
      fatigueSeen,
      minEnergy: Math.round(minEnergy),
      medianNetEnergy: median(nets),
      final: {
        cash: Math.round(state.res.cash),
        reputation: Math.round(state.res.reputation),
        knowledge: Math.round(state.res.knowledge),
        compliance: Math.round(state.res.compliance),
        energy: Math.round(state.res.energy),
        totalIncome: Math.round(state.stats.totalIncome),
        deliveries: state.stats.deliveriesPaid,
        reworks: state.stats.reworkTotal,
        overdue: overdueCount,
        badDeals: badDealCount,
        evRep: Math.round(evRepSum),
        repFromAction: Math.round(repFromAction),
        repFromOrder: Math.round(repFromOrder),
        repFromStaff: Math.round(repFromStaff),
        fatigueFree: state.flags.includes('fatigued') ? 0 : 1,
      },
    }
  }

  /** 关卡结束不是终局：按与 UI 相同的口径做一次关卡推进，可能才真正进入结局 */
  const handleStageEnd = (outcome: TurnOutcome): Outcome | null => {
    if (outcome.kind !== 'stageEnd') return null
    const pending = pendingOf(state, pack)
    const decision = stageDecision(pending.stage, pending.mainDone, pending.mainTotal, strategy, policy, state)
    const stepped = applyStageDecision(state, pack, decision)
    state = stepped.state
    if (state.stage > stageReached) stageReached = state.stage
    return stepped.screen === 'ending' ? finish({ kind: 'continue' }) : null
  }

  for (let guard = 0; guard < 400; guard++) {
    if (trace) {
      console.log(
        `[trace] it=${guard} day=${state.day} stage=${state.stage} phase=${state.phase} len=${stageLength(state, pack)} cash=${Math.round(state.res.cash)} energy=${Math.round(state.res.energy)} bed=${state.streak.bedCount} income=${Math.round(state.stats.totalIncome)} paid=${state.stats.deliveriesPaid} act=${state.orders.filter((order) => order.status === 'active').length}`,
      )
    }

    if (state.phase === 'awaitEvent') {
      const choice = pickEventChoice(state, strategy, policy)
      if (state.stage === 1) stage1Events++
      const step = resolveEventChoice(state, choice, pack)
      evRepSum += step.result.event?.appliedEffects.reputation ?? 0
      state = step.state
      const done = finish(step.result.outcome)
      if (done) return done
      const staged = handleStageEnd(step.result.outcome)
      if (staged) return staged
      continue
    }

    state = planDay(state, strategy, policy)
    const { result, state: after } = resolveTurn(state, pack)
    const repBefore = state.res.reputation
    state = after
    const overdue = result.orders.filter((item) => item.kind === 'overdue').length
    const rework = result.orders.filter((item) => item.kind === 'rework').length
    const lost = result.orders.filter((item) => item.kind === 'lost').length
    const staffErr = result.staffErrors.length
    overdueCount += overdue
    badDealCount += lost
    // 信誉来源分解：行动（人脉）+ 订单（交付/逾期/返工）+ 员工出错 + 事件
    const dayActionRep = result.applied.reduce((sum, item) => sum + (item.delta.reputation ?? 0), 0)
    const dayStaffLoss = staffErr * BALANCE.staff.errorReputationHit
    const dayDelta = state.res.reputation - repBefore
    repFromAction += dayActionRep
    repFromStaff += dayStaffLoss
    repFromOrder += dayDelta - dayActionRep + dayStaffLoss
    if (trace) {
      console.log(
        `[rep] day=${result.day} ${repBefore.toFixed(1)}→${state.res.reputation.toFixed(1)} overdue=${overdue} rework=${rework} badDeal=${lost} staffErr=${staffErr} actionRep=${dayActionRep.toFixed(1)} orderRep=${(dayDelta - dayActionRep + dayStaffLoss).toFixed(1)}`,
      )
    }
    fatigueSeen ||= state.flags.includes('fatigued')
    minEnergy = Math.min(minEnergy, state.res.energy)
    nets.push(result.settlement.energyRecovered - result.settlement.energyUsed)

    const done = finish(result.outcome)
    if (done) return done
    const staged = handleStageEnd(result.outcome)
    if (staged) return staged
  }

  throw new Error(`模拟未结束：class=${classId} strategy=${strategy} seed=${seed} day=${state.day}`)
}

/** 每日安排：订阅工具 → 接受订单 → 填三个时段 */
function planDay(state: GameState, strategy: Strategy, policy: Rng): GameState {
  let next = state

  if (strategy !== 'random') {
    // 会玩的人：现金宽裕时先买生产力，再买质量工具，并优先练「AI 编码」（质量 +5/级）
    if (!next.tools.includes('tl_ai_code') && next.res.cash > 3000) next = { ...next, tools: [...next.tools, 'tl_ai_code'] }
    if (!next.tools.includes('tl_design') && next.res.cash > 4500) next = { ...next, tools: [...next.tools, 'tl_design'] }
    if (!next.tools.includes('tl_finance') && next.res.compliance < 55 && next.res.cash > 2500) {
      next = { ...next, tools: [...next.tools, 'tl_finance'] }
    }
  }

  const wanted = strategy === 'aggressive' ? 3 : strategy === 'steady' ? 2 : policy.chance(0.5) ? 1 : 0
  const qualityNow = estimateQuality(next, pack)
  for (const order of next.orders.filter((item) => item.status === 'offered')) {
    const activeNow = next.orders.filter((item) => item.status === 'active').length
    if (activeNow >= wanted) break
    // 会玩的人不接自己做不完的活：宁可少一单，也不要逾期毁口碑
    if (strategy === 'steady' && next.res.energy < 45) break
    // 会玩的人看得懂「客户期望质量」，只在有明显把握时接单
    if (strategy === 'steady' && order.expectedQuality + BALANCE.sim.qualitySlack > qualityNow) continue
    next = acceptOrder(next, order.id, strategy !== 'random', pack)
  }
  const plans: (ActionPlan | null)[] = [null, null, null]
  for (let slot = 0; slot < 3; slot++) plans[slot] = chooseCard(next, strategy, policy, slot)
  return { ...next, slots: plans }
}

function chooseCard(state: GameState, strategy: Strategy, policy: Rng, slot: number): ActionPlan | null {
  const activeOrder = state.orders.find((item) => item.status === 'active')

  if (strategy === 'aggressive') {
    if (activeOrder) return { cardId: 'deliver', orderId: activeOrder.id }
    return state.res.traffic > 25 ? { cardId: 'content' } : { cardId: 'network' }
  }

  if (strategy === 'random') {
    const cards = ['deliver', 'content', 'learn', 'network', 'rest', 'explore', 'private', 'buildStaff']
    const cardId = cards[policy.int(cards.length)]!
    if (cardId === 'deliver') return activeOrder ? { cardId, orderId: activeOrder.id } : null
    if (cardId === 'buildStaff') {
      const dept = pack.staff.find((item) => !state.staff.some((built) => built.dept === item.id))
      return dept && state.res.cash > dept.buildCost ? { cardId, deptId: dept.id } : null
    }
    if (cardId === 'learn') return { cardId, skillId: lowestSkill(state)?.id }
    return { cardId }
  }

  // steady：先补最缺的目标，且永远给自己留恢复；按交期优先，而不是按性价比挑肥
  const urgent = state.orders
    .filter((item) => item.status === 'active')
    .sort((a, b) => a.deadlineDay - b.deadlineDay || b.price / b.workTotal - a.price / a.workTotal)[0]
  if (state.flags.includes('fatigued') && slot === 0) return { cardId: 'rest' }
  if (state.res.energy < 30) return { cardId: 'rest' }
  // 晚间默认休息：2 产能 + 1 休息是 docs/02 §2.2 的标准循环。
  // 2026-12-31 审查 P0 修正：旧版「energy<45 才休息」实际打成 3 产能，
  // 连负 4 天触发疲劳后恢复更少、深陷其中（12000 局疲劳率 100%、净精力中位 −8）。
  // 修正后平时早睡，只有交期明晚就到且活没干完才连夜赶工——压力来自节奏，不来自常态透支。
  const crunch =
    urgent && urgent.deadlineDay - state.day <= 1 && urgent.workDone < urgent.workTotal
  if (slot === 2 && !crunch) return { cardId: 'rest' }
  // 会玩的人把合规维持在能开票的线上，而不是等到出事了才补
  const complianceFloor = pack.tools.some((tool) => tool.id === 'tl_finance') && state.tools.includes('tl_finance') ? 55 : 62
  if (state.res.compliance < complianceFloor && slot !== 2) return { cardId: 'admin' }
  // 第 2 关的接单能力取决于质量水位，而质量吃 sk_code 的等级：优先把它练起来
  const codeLevel = state.skills.sk_code?.level ?? 0
  if (slot === 1 && codeLevel < BALANCE.skill.maxLevel && state.res.cash > 4000 && !state.flags.includes('fatigued')) {
    return { cardId: 'learn', skillId: 'sk_code' }
  }
  if (urgent) return { cardId: 'deliver', orderId: urgent.id }

  const gap = goalProgress(state, pack).items.find((item) => !item.done && item.kind === 'main')
  const cheap = lowestSkill(state)
  switch (gap?.id) {
    case 'M1.2':
      return cheap && state.res.knowledge < BALANCE.goal.s1.knowledge - 8 && slot === 0 && cheap.learnCostCash <= state.res.cash
        ? { cardId: 'learn', skillId: cheap.id }
        : { cardId: 'content' }
    case 'M2.3': {
      const dept = pack.staff.find((item) => !state.staff.some((built) => built.dept === item.id))
      return dept && state.res.cash > dept.buildCost + 1500 ? { cardId: 'buildStaff', deptId: dept.id } : { cardId: 'content' }
    }
    default:
      return state.res.traffic > 55 ? { cardId: 'network' } : { cardId: 'content' }
  }
}

function lowestSkill(state: GameState) {
  return [...pack.skills]
    .filter((spec) => (state.skills[spec.id]?.level ?? 0) < BALANCE.skill.maxLevel)
    .sort((a, b) => (state.skills[a.id]?.level ?? 0) - (state.skills[b.id]?.level ?? 0))[0]
}

function pickEventChoice(state: GameState, strategy: Strategy, policy: Rng): number {
  const event = state.pendingEvent?.event
  if (!event) return 0
  if (strategy === 'random') return policy.int(event.choices.length)
  if (strategy === 'aggressive') return 0
  let best = 0
  let bestScore = Number.NEGATIVE_INFINITY
  event.choices.forEach((choice, index) => {
    const effects = choice.effects
    const score =
      (effects.cash ?? 0) / 400 +
      (effects.energy ?? 0) +
      (effects.reputation ?? 0) * 0.6 +
      (effects.knowledge ?? 0) * 1.2 +
      (effects.compliance ?? 0) * 0.4 -
      (choice.risk ? 3 : 0)
    if (score > bestScore) {
      bestScore = score
      best = index
    }
  })
  return best
}

/** 与 UI 同口径：延期只有一次（docs/02 §4.1） */
function stageDecision(
  stage: StageId,
  mainDone: number,
  mainTotal: number,
  strategy: Strategy,
  policy: Rng,
  state: GameState,
): StageDecision {
  if (stage >= BALANCE.maxStage) return 'ending' // 终关结束才出结局（迭代 P1-3/B 三关）
  if (mainDone >= mainTotal) return 'next'
  if (mainDone < 2) return 'ending'
  if (!canDelay(state)) return strategy === 'aggressive' ? 'force' : 'ending'
  if (strategy === 'aggressive') return 'force'
  if (strategy === 'random') return policy.chance(0.5) ? 'delay' : 'force'
  return state.res.cash > 4000 ? 'delay' : 'force'
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`

const mean = (values: number[]): number =>
  values.length === 0 ? 0 : Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10

const runs = Number(process.env.RUNS ?? BALANCE.sim.runs)
const debugSeed = process.env.DEBUG_SEED ? Number(process.env.DEBUG_SEED) : undefined
const outcomes: Outcome[] = []
const t0 = Date.now()
for (const classId of CLASS_IDS) {
  for (const strategy of STRATEGIES) {
    const count = debugSeed ? 1 : runs
    for (let index = 0; index < count; index++) {
      const seed = debugSeed ?? (index * 2654435761 + classId.length * 7919 + strategy.length * 104729) >>> 0
      outcomes.push(runGame(classId, strategy, seed))
    }
  }
}

interface Row {
  classId: string
  strategy: Strategy
  runs: number
  reachedStage2: number
  reachedEnding: number
  goodEnding: number
  superEnding: number
  bankrupt: number
  endings: Record<string, number>
  medianDays: number
  medianEvents: number
  medianNetEnergy: number
  fatigueRate: number
  avgIncome: number
  minEnergyAvg: number
}

const rows: Row[] = []
for (const classId of CLASS_IDS) {
  for (const strategy of STRATEGIES) {
    const subset = outcomes.filter((item) => item.classId === classId && item.strategy === strategy)
    if (subset.length === 0) continue
    const endings: Record<string, number> = {}
    for (const item of subset) endings[item.endingId] = (endings[item.endingId] ?? 0) + 1
    rows.push({
      classId,
      strategy,
      runs: subset.length,
      // 迭代 P1-3/B 三关后：通过率 = 到达过第 2 关及以后（stageReached >= 2）
      reachedStage2: subset.filter((item) => item.stageReached >= 2).length / subset.length,
      reachedEnding: subset.filter((item) => item.endingId.startsWith('ed_')).length / subset.length,
      goodEnding: subset.filter((item) => item.endingId === 'ed_super' || item.endingId === 'ed_boutique').length / subset.length,
      superEnding: subset.filter((item) => item.endingId === 'ed_super').length / subset.length,
      bankrupt: subset.filter((item) => item.bankrupt).length / subset.length,
      endings,
      medianDays: median(subset.map((item) => item.days)),
      medianEvents: median(subset.map((item) => item.stage1Events)),
      medianNetEnergy: median(subset.map((item) => item.medianNetEnergy)),
      fatigueRate: subset.filter((item) => item.fatigueSeen).length / subset.length,
      avgIncome: Math.round(subset.reduce((sum, item) => sum + item.income, 0) / subset.length),
      minEnergyAvg: Math.round(subset.reduce((sum, item) => sum + item.minEnergy, 0) / subset.length),
    })
  }
}

console.log(`\n模拟 ${outcomes.length} 局，用时 ${((Date.now() - t0) / 1000).toFixed(1)} s\n`)
console.log('职业        策略     到第2关  打完率  破产率  中位天数 第1关事件 中位净精力 最低精力 疲劳率  平均收入')
for (const row of rows) {
  console.log(
    row.classId.padEnd(12),
    row.strategy.padEnd(9),
    pct(row.reachedStage2).padStart(7),
    pct(row.reachedEnding).padStart(7),
    pct(row.bankrupt).padStart(7),
    String(row.medianDays).padStart(8),
    String(row.medianEvents).padStart(9),
    String(row.medianNetEnergy.toFixed(1)).padStart(10),
    String(row.minEnergyAvg).padStart(9),
    pct(row.fatigueRate).padStart(8),
    String(row.avgIncome).padStart(10),
  )
}

console.log('\n结局分布（稳健策略；每列一个职业）')
const steady = rows.filter((row) => row.strategy === 'steady')
for (const id of [...new Set(steady.flatMap((row) => Object.keys(row.endings)))].sort()) {
  console.log(' ', id.padEnd(20), steady.map((row) => pct((row.endings[id] ?? 0) / row.runs).padStart(7)).join(' '))
}

/**
 * 条件级诊断（DIAG=1）：好结局拿不到时，先看清卡在哪一条，而不是猜阈值。
 */
if (process.env.DIAG === '1') {
  const good = (id: 'ed_super' | 'ed_boutique'): [string, number][] => {
    const subset = outcomes.filter((item) => item.strategy === 'steady')
    const rules = (id === 'ed_super'
      ? [
          ['累计收款', (o: Outcome) => o.final.totalIncome >= BALANCE.ending.super.totalIncome],
          ['现金', (o: Outcome) => o.final.cash >= BALANCE.ending.super.cash],
          ['信誉', (o: Outcome) => o.final.reputation >= BALANCE.ending.super.reputation],
          ['知识', (o: Outcome) => o.final.knowledge >= BALANCE.ending.super.knowledge],
          ['精力', (o: Outcome) => o.final.energy >= BALANCE.ending.super.energy],
          ['无疲劳', (o: Outcome) => o.final.fatigueFree === 1],
        ]
      : [
          ['现金', (o: Outcome) => o.final.cash >= BALANCE.ending.boutique.cash],
          ['信誉', (o: Outcome) => o.final.reputation >= BALANCE.ending.boutique.reputation],
          ['合规', (o: Outcome) => o.final.compliance >= BALANCE.ending.boutique.compliance],
          ['交付数', (o: Outcome) => o.final.deliveries >= BALANCE.ending.boutique.deliveriesPaid],
        ]) as [string, (o: Outcome) => boolean][]
    return rules.map(([label, test]) => [label, subset.filter(test).length / Math.max(1, subset.length)])
  }
  for (const id of ['ed_super', 'ed_boutique'] as const) {
    console.log(`\n条件达标率（steady 全职业合并）：${id}`)
    for (const [label, rate] of good(id)) console.log('  ', label.padEnd(8), pct(rate).padStart(8))
  }
  // 2026-12-31 审查：按职业拆条件通过率——职业公平门禁不过时，先看阈值卡在谁头上
  const classRows = (o: Outcome): [string, number, number, number, number, number][] => [
    [o.classId, o.final.cash, o.final.reputation, o.final.compliance, o.final.totalIncome, o.final.deliveries],
  ]
  const perClass = new Map<string, { cash: number[]; rep: number[]; comp: number[]; income: number[]; deliv: number[] }>()
  for (const item of outcomes.filter((x) => x.strategy === 'steady')) {
    for (const [cls, cash, rep, comp, income, deliv] of classRows(item)) {
      const bucket = perClass.get(cls) ?? { cash: [], rep: [], comp: [], income: [], deliv: [] }
      bucket.cash.push(cash)
      bucket.rep.push(rep)
      bucket.comp.push(comp)
      bucket.income.push(income)
      bucket.deliv.push(deliv)
      perClass.set(cls, bucket)
    }
  }
  console.log(`\n分职业达标率@当前阈值（cash≥${BALANCE.ending.boutique.cash} rep≥${BALANCE.ending.boutique.reputation} comp≥${BALANCE.ending.boutique.compliance} income≥${BALANCE.ending.super.totalIncome} deliv≥${BALANCE.ending.boutique.deliveriesPaid}）`)
  for (const [cls, b] of perClass) {
    const rate = (arr: number[], t: number): string => pct(arr.filter((v) => v >= t).length / arr.length)
    console.log(
      `  ${cls.padEnd(12)} cash ${rate(b.cash, BALANCE.ending.boutique.cash).padStart(6)} rep ${rate(b.rep, BALANCE.ending.boutique.reputation).padStart(6)} comp ${rate(b.comp, BALANCE.ending.boutique.compliance).padStart(6)} income ${rate(b.income, BALANCE.ending.super.totalIncome).padStart(6)} deliv ${rate(b.deliv, BALANCE.ending.boutique.deliveriesPaid).padStart(6)}`,
    )
  }
  const finals = outcomes.filter((item) => item.strategy === 'steady')
  const head = ['cash', 'rep', 'knowledge', 'compliance', 'energy', 'income', 'deliveries', 'reworks', 'overdue', 'badDeals', 'repAct', 'repOrd', 'repStaff']
  console.log(`\n稳健全业终值（repAct/repOrd/repStaff = 信誉来源分解，事件另计）\n   ${'class'.padEnd(12)} ${head.map((k) => k.padStart(10)).join(' ')}`)
  const finalRow = (label: string, subset: Outcome[]): string =>
    `   ${label.padEnd(12)} ${[
      median(subset.map((item) => item.final.cash)),
      median(subset.map((item) => item.final.reputation)),
      median(subset.map((item) => item.final.knowledge)),
      median(subset.map((item) => item.final.compliance)),
      median(subset.map((item) => item.final.energy)),
      median(subset.map((item) => item.final.totalIncome)),
      median(subset.map((item) => item.final.deliveries)),
      median(subset.map((item) => item.final.reworks)),
      mean(subset.map((item) => item.final.overdue)),
      mean(subset.map((item) => item.final.badDeals)),
      mean(subset.map((item) => item.final.repFromAction)),
      mean(subset.map((item) => item.final.repFromOrder)),
      mean(subset.map((item) => item.final.repFromStaff)),
    ]
      .map((value) => String(value).padStart(10))
      .join(' ')}`
  for (const classId of CLASS_IDS) console.log(finalRow(classId, finals.filter((item) => item.classId === classId)))
  console.log(finalRow('合并', finals))
  console.log('   事件给的真实信誉（均值）：', mean(finals.map((item) => item.final.evRep)))
}

const problems: string[] = []
// 死锁：会玩的人（steady）必须能过第 1 关，并且至少有人能拿到正经结局（docs/01 AC-201b）
for (const row of rows.filter((item) => item.strategy === 'steady')) {
  if (row.reachedStage2 <= 0) problems.push(`${row.classId}/steady 到不了第 2 关（死锁）`)
  if (row.reachedEnding <= 0) problems.push(`${row.classId}/steady 拿不到任何 ed_* 结局（结局表或终局判定有问题）`)
}
for (const row of steady) {
  if (row.reachedStage2 < 0.55) problems.push(`${row.classId}/steady 第 1 关通过率 ${pct(row.reachedStage2)} < 55%（docs/01 §7.2）`)
  if (row.reachedEnding < 0.6) problems.push(`${row.classId}/steady 完整打完率 ${pct(row.reachedEnding)} < 60%（认真玩应当基本能打完）`)
  if (row.medianEvents < 8 || row.medianEvents > 18) problems.push(`${row.classId}/steady 第 1 关事件数 ${row.medianEvents} 不在 8~18（迭代 P1-3 第 1 关延长到 40 天）`)
  if (row.bankrupt > 0.15) problems.push(`${row.classId}/steady 破产率 ${pct(row.bankrupt)} > 15%`)
  // 2026-12-31 审查 P0：疲劳绝不常态化（双向门禁，取代旧版「≥40%」下限）。
  // 订单工期容量（60WP/天）远高于最大单需求（16.7WP/天），纪律性玩法结构上无需常态赶工，
  // 旧下限会把「2 产能 + 1 休息」的标准循环判成不及格。
  if (row.fatigueRate > 0.3) problems.push(`${row.classId}/steady 疲劳率 ${pct(row.fatigueRate)} > 30%（疲劳不应成为稳健打法的常态）`)
  if (row.medianNetEnergy < 2 || row.medianNetEnergy > 18) {
    problems.push(`${row.classId}/steady 中位净精力 ${row.medianNetEnergy.toFixed(1)} 不在 [+2, +18]（2 产能 + 1 休息应为正且不过剩）`)
  }
}
// 结局分布是「这款游戏难不难」的总判定，按合并样本看；逐职业只守住「有没有可行路径」
const pooledSteady = outcomes.filter((item) => item.strategy === 'steady')
const pooledGood =
  pooledSteady.filter((item) => item.endingId === 'ed_super' || item.endingId === 'ed_boutique').length /
  Math.max(1, pooledSteady.length)
const pooledSuper = pooledSteady.filter((item) => item.endingId === 'ed_super').length / Math.max(1, pooledSteady.length)
if (pooledGood < 0.2 || pooledGood > 0.6) problems.push(`合并 steady 局「活得好」率 ${pct(pooledGood)} 不在 20%~60%`)
if (pooledSuper < 0.05 || pooledSuper > 0.25) problems.push(`合并 steady 局「超级个体」率 ${pct(pooledSuper)} 不在 5%~25%`)
for (const row of steady) {
  if (row.goodEnding < 0.05) problems.push(`${row.classId}/steady 好结局率 ${pct(row.goodEnding)} < 5%（该职业没有可行路径）`)
}
/**
 * 职业公平：某个职业拿不到好结局不是「流派差异」，而是它被数值悄悄判了死刑。
 * 内容职业曾落后最强职业 29pp，差距全在信誉——流量优势换不来交付量。
 */
const goods = steady.map((row) => row.goodEnding)
if (goods.length > 1) {
  const spread = Math.max(...goods) - Math.min(...goods)
  if (spread > 0.2) {
    problems.push(
      `职业公平：好结局率最高 ${pct(Math.max(...goods))} 与最低 ${pct(Math.min(...goods))} 相差 ${pct(spread)} > 20pp`,
    )
  }
}
console.log(`\n合并 steady：活得好 ${pct(pooledGood)} · 超级个体 ${pct(pooledSuper)}`)

// 激进：换钱换健康，打完率不低但必须常带疲劳（docs/02 §2.2 校验点）
for (const row of rows.filter((item) => item.strategy === 'aggressive')) {
  // 迭代 P1-3/B：周期延长到 150 天，激进打法（100% 疲劳）的健康崩塌概率上升，打完率门禁 40%→15%
  if (row.reachedEnding < 0.15) problems.push(`${row.classId}/aggressive 打完率 ${pct(row.reachedEnding)} < 15%`)
  if (row.fatigueRate < 0.6) problems.push(`${row.classId}/aggressive 疲劳率 ${pct(row.fatigueRate)} < 60%（透支机制没生效）`)
}
// 稳健的疲劳/净精力双向门禁已并入上方 steady 主块（2026-12-31 审查 P0 收口）。
for (const row of rows.filter((item) => item.strategy === 'random')) {
  // 2026-12-31 审查重定标：精力经济修复（休息恢复 44、员工质量 36）抬高了整体地板，
  // 摆烂的破产率从 ~65% 降到 ~52%，但仍是三策略中最差（steady 打完 ~97%），方向不变。
  if (row.bankrupt < 0.45) problems.push(`${row.classId}/random 破产率 ${pct(row.bankrupt)} < 45%（摆烂应当很危险）`)
  if (row.reachedEnding > 0.5) problems.push(`${row.classId}/random 打完率 ${pct(row.reachedEnding)} > 50%（乱玩不该稳定通关）`)
}
for (const row of steady) {
  for (const [id, count] of Object.entries(row.endings)) {
    const share = count / row.runs
    if (share > 0.65 && id !== 'ed_job') problems.push(`${row.classId}/steady 结局 ${id} 占比 ${pct(share)} 过于集中`)
  }
}

mkdirSync(join(process.cwd(), 'docs', 'balance'), { recursive: true })
const header = 'class,strategy,runs,reachedStage2,reachedEnding,bankrupt,medianDays,medianStage1Events,medianNetEnergy,minEnergyAvg,fatigueRate,avgIncome,endings'
const csv = [
  header,
  ...rows.map((row) =>
    [
      row.classId,
      row.strategy,
      row.runs,
      row.reachedStage2.toFixed(4),
      row.reachedEnding.toFixed(4),
      row.bankrupt.toFixed(4),
      row.medianDays,
      row.medianEvents,
      row.medianNetEnergy.toFixed(2),
      row.minEnergyAvg,
      row.fatigueRate.toFixed(4),
      row.avgIncome,
      Object.entries(row.endings)
        .map(([id, n]) => `${id}:${(n / row.runs).toFixed(3)}`)
        .join('|'),
    ].join(','),
  ),
].join('\n')
writeFileSync(join(process.cwd(), 'docs', 'balance', 'summary.csv'), csv, 'utf8')

if (problems.length > 0) {
  console.error(`\n门禁 G-BAL 未通过（${problems.length} 项）：`)
  for (const problem of problems) console.error('  · ' + problem)
  process.exit(1)
}
console.log('\n门禁 G-BAL 通过')
