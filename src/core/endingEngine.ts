import { goalMetricValue, type GoalMetric } from './goalEngine'
import type { ContentPack, EndingRule, GameState } from './types'

export type EndingMetric = GoalMetric | 'energy' | 'fatigueFree'

function value(state: GameState, metric: EndingMetric): number {
  if (metric === 'energy') return state.res.energy
  if (metric === 'fatigueFree') return state.flags.includes('fatigued') ? 0 : 1
  return goalMetricValue(state, metric)
}

/** 按 order 升序求值，首个全命中者即结局；兜底项保证完备（docs/02 §7.3） */
export function evaluateEnding(state: GameState, pack: ContentPack): EndingRule {
  const ordered = [...pack.endings].sort((a, b) => a.order - b.order)
  for (const rule of ordered) {
    if (rule.requires.every((req) => (req.op === '>=' ? value(state, req.metric) >= req.target : value(state, req.metric) <= req.target))) {
      return rule
    }
  }
  return ordered[ordered.length - 1]!
}

export interface MissedRequirement {
  metric: EndingMetric
  target: number
  current: number
  gap: number
}

/** 结局页「差在哪」：取最高优先结局中未达成的条件（docs/02 §7.4） */
export function missedFor(state: GameState, pack: ContentPack): MissedRequirement[] {
  const got = evaluateEnding(state, pack)
  const index = [...pack.endings].sort((a, b) => a.order - b.order).findIndex((rule) => rule.id === got.id)
  const better = [...pack.endings]
    .sort((a, b) => a.order - b.order)
    .slice(0, Math.max(index, 1))
    .filter((rule) => rule.requires.length > 0)
  const misses: MissedRequirement[] = []
  for (const rule of better) {
    for (const req of rule.requires) {
      const current = value(state, req.metric)
      if (req.op === '>=' && current < req.target) {
        misses.push({ metric: req.metric, target: req.target, current, gap: req.target - current })
      }
    }
  }
  return misses.sort((a, b) => b.gap - a.gap).slice(0, 4)
}
