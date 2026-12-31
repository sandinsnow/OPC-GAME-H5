import { BALANCE } from './balance'
import type { ContentPack, EventEffects, GameState } from './types'

/** 复盘（docs/02 §7）。只读 state.history，不产生任何新状态。 */

export interface KeyDecision {
  day: number
  eventId: string
  title: string
  choiceText: string
  magnitude: number
  score: number
}

const EFFECT_KEYS = ['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance'] as const

function magnitudeOf(effects: EventEffects): number {
  let sum = 0
  for (const key of EFFECT_KEYS) {
    const value = effects[key]
    if (value === undefined) continue
    // 现金按千折算，避免绝对值把其他资源彻底压过去
    sum += key === 'cash' ? Math.abs(value) / 1000 : Math.abs(value)
  }
  return sum
}

export function keyDecisions(state: GameState, pack: ContentPack): KeyDecision[] {
  const stageLengthTotal = pack.stages.reduce((sum, stage) => sum + stage.days, 0)
  const scored: KeyDecision[] = []
  for (const record of state.history) {
    if (!record.event) continue
    const event = pack.events.find((item) => item.id === record.event?.eventId)
    const choice = event?.choices[record.event.choiceIndex]
    if (!event || !choice) continue
    const irreversible = event.onceOnly === true || event.scripted !== undefined ? 1 : 0
    const proximity = record.day / stageLengthTotal
    const magnitude = magnitudeOf(choice.effects)
    scored.push({
      day: record.day,
      eventId: event.id,
      title: event.title,
      choiceText: choice.text,
      magnitude,
      score: magnitude * (1 + irreversible) * (1 + proximity),
    })
  }
  scored.sort((a, b) => b.score - a.score)
  const top = scored.slice(0, 5)
  return top.sort((a, b) => a.day - b.day)
}

export interface Insight {
  key: string
  params: Record<string, number | string>
}

/** 无效动作识别（docs/02 §6.4、docs/01 FR-803）：阈值判定，文案在 texts 表 */
export function insights(state: GameState): Insight[] {
  const counts = new Map<string, number>()
  for (const record of state.history) {
    for (const plan of record.slots) {
      if (!plan) continue
      counts.set(plan.cardId, (counts.get(plan.cardId) ?? 0) + 1)
    }
  }
  const learn = counts.get('learn') ?? 0
  const deliver = counts.get('deliver') ?? 0
  const limits = BALANCE.insight
  const out: Insight[] = []

  if (learn > deliver * limits.prepareRatio && state.stats.deliveriesPaid < 2) {
    out.push({ key: 'tx.insight.prepare', params: { learn, deliver } })
  }
  if (state.trackSwitches >= limits.trackSwitchMin) out.push({ key: 'tx.insight.trackSwitch', params: { n: state.trackSwitches } })
  if (state.stats.reworkTotal >= limits.reworkMin) out.push({ key: 'tx.insight.perfection', params: { n: state.stats.reworkTotal } })
  if (state.stats.nightWork >= limits.nightWorkMin) out.push({ key: 'tx.insight.overdraft', params: { n: state.stats.nightWork } })
  if (state.tools.length >= limits.toolCountMin && state.res.cash < limits.toolCashBelow) {
    out.push({ key: 'tx.insight.toolHabit', params: { n: state.tools.length, cash: Math.round(state.res.cash) } })
  }
  return out
}
