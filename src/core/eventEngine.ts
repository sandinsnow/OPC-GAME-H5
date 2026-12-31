import { BALANCE } from './balance'
import { clampResource, energyCap, eventChance } from './formulas'
import type { Rng } from './rng'
import { TAG } from './types'
import type {
  ContentPack,
  EventEffects,
  GameEvent,
  GameState,
  PreviewHints,
  RecentChoice,
  ResolvedEvent,
  ResourceKey,
} from './types'

const EFFECT_KEYS: ResourceKey[] = ['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance']

function conditionValue(state: GameState, key: string): number {
  if (key === 'lateNights') return state.streak.lateNights
  if (key === 'deliveriesPaid') return state.stats.deliveriesPaid
  if (key === 'reworkTotal') return state.stats.reworkTotal
  if (key === 'totalIncome') return state.stats.totalIncome
  return state.res[key as ResourceKey] ?? 0
}

export function matchesCondition(state: GameState, event: GameEvent): boolean {
  for (const [key, [op, target]] of Object.entries(event.condition ?? {})) {
    const value = conditionValue(state, key)
    const ok =
      op === '>=' ? value >= target : op === '>' ? value > target : op === '<=' ? value <= target : value < target
    if (!ok) return false
  }
  return true
}

/** 失衡度 0~3：把玩家的坏习惯变成内容的强度（docs/02 §5 第 4 步） */
export function imbalanceScore(state: GameState): number {
  let score = 0
  if (state.streak.lateNights >= 3) score += 1
  if (state.res.energy < BALANCE.energy.lowThreshold * 2) score += 1
  if (state.res.cash < 1500) score += 1
  if (state.learningsThisStage >= 2 && state.stats.deliveriesPaid === 0) score += 1
  if (state.trackSwitches >= 2) score += 1
  return Math.min(BALANCE.event.maxImbalanceFactor, score)
}

function tagWeightMult(tag: GameEvent['tag'], state: GameState): number {
  const bias = BALANCE.tagBias
  let mult = 1
  if (tag === TAG.health && (state.streak.lateNights >= bias.lateNightsAtLeast || state.res.energy < bias.energyBelow)) mult *= bias.healthMult
  if (tag === TAG.perfection && state.learningsThisStage >= bias.learnMin && state.stats.deliveriesPaid === 0) mult *= bias.perfectionMult
  if (tag === TAG.cashflow && state.res.cash < bias.cashBelow) mult *= bias.cashflowMult
  if (tag === TAG.compliance && state.res.compliance < bias.complianceBelow) mult *= bias.complianceMult
  if (tag === TAG.hype && state.trackSwitches >= 1) mult *= bias.hypeMult
  if (tag === TAG.platform && state.res.traffic > bias.trafficAbove) mult *= bias.platformMult
  if (tag === TAG.tool && state.tools.length >= bias.toolsAtLeast) mult *= bias.toolMult
  // 「私人事务」买来的缓冲期，降低健康与合规类事件的命中率
  if (state.timers.privateBuffer > 0 && (tag === TAG.health || tag === TAG.compliance)) mult *= bias.privateBufferMult
  return mult
}

export interface DrawRequest {
  state: GameState
  pack: ContentPack
  rng: Rng
  day: number
}

/** 从池中选一个事件；返回 null 表示本日无事件 */
export function drawEvent(req: DrawRequest): { event: GameEvent; probability: number } | null {
  const { state, pack, rng, day } = req
  const probability = eventChance(imbalanceScore(state))

  // 连锁后续最高优先（迭代 P1-2）：玩家选过带 chain 的选项，到日子必须兑现，
  // 不被概率判定挡掉；bedridden/resting 的跳过在调用方，这里只管到日子就给。
  if (state.timers.followUp && day >= state.timers.followUp.dueDay) {
    const followUp = pack.events.find((event) => event.id === state.timers.followUp!.eventId)
    if (followUp) return { event: followUp, probability }
  }

  // 脚本事件优先：docs/02 §3.3 要求「开局第一单」在第 1~3 日必触发，不能被概率判定挡掉
  const scripted = pack.events.find(
    (event) =>
      event.scripted !== undefined &&
      event.scripted.stage === state.stage &&
      day >= event.scripted.dayMin &&
      day <= event.scripted.dayMax &&
      !state.eventState.usedOnce.includes(event.id),
  )
  if (scripted) return { event: scripted, probability }

  const guaranteed = state.streak.quietDays >= BALANCE.event.guaranteedAfterQuietDays
  if (!guaranteed && !rng.chance(probability)) return null

  const candidates = pack.events.filter((event) => {
    if (event.scripted) return false
    if (event.stageRange[0] > state.stage || event.stageRange[1] < state.stage) return false
    if (event.onceOnly && state.eventState.usedOnce.includes(event.id)) return false
    const lastUsed = state.eventState.lastUsedDay[event.id]
    const cooldown = event.cooldownDays ?? BALANCE.event.defaultCooldownDays
    if (lastUsed !== undefined && day - lastUsed < cooldown) return false
    return matchesCondition(state, event)
  })
  if (candidates.length === 0) return null

  const weights = candidates.map(
    (event) => event.weight * tagWeightMult(event.tag, state) * (1 - recencyPenalty(event, state)),
  )
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0)
  if (total <= 0) return null
  let roll = rng.next() * total
  for (let index = 0; index < candidates.length; index++) {
    roll -= Math.max(0, weights[index]!)
    if (roll <= 0) return { event: candidates[index]!, probability }
  }
  return { event: candidates[candidates.length - 1]!, probability }
}

/** 同类主题近期出现过则降权，保证「每局体验不同」（docs/01 AC-402b） */
function recencyPenalty(event: GameEvent, state: GameState): number {
  const sameTag = state.eventState.recent.filter((choice) => choice.tag === event.tag).length
  return Math.min(0.6, sameTag * 0.25)
}

/** 选项预估影响（显示代价，不剧透结果，docs/01 FR-404） */
export function previewHints(event: GameEvent): PreviewHints {
  return {
    hints: event.choices.map((choice) => ({
      key: 'tx.event.estimated',
      params: { summary: summarizeEffects(choice.effects) },
    })),
    hasRisk: event.choices.some((choice) => choice.risk !== undefined),
  }
}

export function summarizeEffects(effects: EventEffects): string {
  const parts: string[] = []
  for (const key of EFFECT_KEYS) {
    const value = effects[key]
    if (value === undefined || value === 0) continue
    parts.push(`${key}:${value > 0 ? '+' : ''}${Math.round(value)}`)
  }
  return parts.join(' ') || '0'
}

/** 玩家选定选项 → 应用效果（含风险分支）。这是事件影响状态的唯一入口。 */
export function applyChoice(
  state: GameState,
  event: GameEvent,
  choiceIndex: number,
  rng: Rng,
): { state: GameState; resolved: ResolvedEvent } {
  const choice = event.choices[choiceIndex]
  if (!choice) throw new Error(`事件 ${event.id} 没有选项 ${choiceIndex}`)

  const riskHit = choice.risk !== undefined && rng.chance(choice.risk.chance)
  const appliedEffects = riskHit ? choice.risk!.altEffects : choice.effects
  const cap = energyCap(state.flags.includes('fatigued'))

  const res = { ...state.res }
  for (const key of EFFECT_KEYS) {
    const delta = appliedEffects[key]
    if (delta === undefined) continue
    res[key] = clampResource(key, res[key] + delta, key === 'energy' ? cap : res[key])
  }

  const recent: RecentChoice[] = [
    ...state.eventState.recent,
    { eventId: event.id, tag: event.tag, choiceIndex },
  ].slice(-BALANCE.event.recentChoiceMemory)

  const next: GameState = {
    ...state,
    res,
    eventState: {
      usedOnce: event.onceOnly || event.scripted ? [...state.eventState.usedOnce, event.id] : state.eventState.usedOnce,
      lastUsedDay: { ...state.eventState.lastUsedDay, [event.id]: state.day },
      recent,
    },
  }

  const resolved: ResolvedEvent = {
    event,
    choiceIndex,
    appliedEffects,
    riskHit,
    feedback: riskHit ? choice.risk!.altFeedback : choice.feedback,
    source: 'preset',
  }
  return { state: next, resolved }
}
