import { staffDaysRun } from './gameState'
import type { ContentPack, GameState, GoalProgress, GoalProgressItem, GoalSpec } from './types'

export type GoalMetric = GoalSpec['metric']

function metricValue(state: GameState, metric: GoalMetric): number {
  switch (metric) {
    case 'totalIncome':
      return state.stats.totalIncome
    case 'deliveriesPaid':
      return state.stats.deliveriesPaid
    case 'staffDays':
      return staffDaysRun(state, state.day)
    default:
      return state.res[metric]
  }
}

export function goalItem(state: GameState, spec: GoalSpec): GoalProgressItem {
  const current = metricValue(state, spec.metric)
  const done = spec.op === '>=' ? current >= spec.target : current <= spec.target
  return { id: spec.id, kind: spec.kind, descKey: spec.descKey, current, target: spec.target, op: spec.op, done }
}

export function goalProgress(state: GameState, pack: ContentPack): GoalProgress {
  const stage = pack.stages.find((item) => item.id === state.stage)
  if (!stage) throw new Error(`未知关卡 ${state.stage}`)
  const items = stage.goals.map((spec) => goalItem(state, spec))
  const mains = items.filter((item) => item.kind === 'main')
  return { stage: stage.id, items, mainDone: mains.filter((item) => item.done).length, mainTotal: mains.length }
}

export function mainGoalTarget(state: GameState, pack: ContentPack): number {
  const stage = pack.stages.find((item) => item.id === state.stage)
  return stage?.goals.filter((goal) => goal.kind === 'main').length ?? 0
}

/**
 * 关卡结束日 = 前面所有关卡时长之和 + 当前关卡时长 + 「延期」追加天数。
 * days 是时长而非绝对日期，所以第 2 关（45 天）实际结束于第 75 天（docs/02 §4）。
 */
export function stageLength(state: GameState, pack: ContentPack): number {
  const cumulative = pack.stages
    .filter((stage) => stage.id <= state.stage)
    .reduce((sum, stage) => sum + stage.days, 0)
  return cumulative + state.timers.extraDays
}

export { metricValue as goalMetricValue }
