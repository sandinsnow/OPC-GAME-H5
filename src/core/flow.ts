import { evaluateEnding } from './endingEngine'
import { goalProgress } from './goalEngine'
import { BALANCE } from './balance'
import type { StageId } from './types'
import type { ContentPack, GameState } from './types'

/**
 * 关卡推进的唯一决策点（docs/02 §4.1、§4.2）。
 * app/store 与 scripts/sim 都走这里，避免「真玩法」和「模拟玩家」两套逻辑分叉。
 */
export type StageDecision = 'next' | 'delay' | 'force' | 'ending'

export interface StagePending {
  stage: StageId
  mainDone: number
  mainTotal: number
}

export function pendingOf(state: GameState, pack: ContentPack): StagePending {
  const progress = goalProgress(state, pack)
  return { stage: state.stage, mainDone: progress.mainDone, mainTotal: progress.mainTotal }
}

/** 延期只有一次：否则玩家可以无限刷天数 */
export function canDelay(state: GameState): boolean {
  return state.timers.extraDays < BALANCE.stage2.delayDays
}

/** 玩家（或模拟策略）在超期时该面对什么选择 */
export function availableDecision(pending: StagePending, delayable: boolean): StageDecision {
  if (pending.stage === 2) return 'ending'
  if (pending.mainDone >= pending.mainTotal) return 'next'
  if (pending.mainDone === 2 && delayable) return 'delay'
  return 'ending'
}

export interface StageOutcome {
  state: GameState
  screen: 'game' | 'ending'
  endingId?: string
}

export function applyStageDecision(state: GameState, pack: ContentPack, decision: StageDecision): StageOutcome {
  switch (decision) {
    case 'delay': {
      const next: GameState = {
        ...state,
        day: state.day + 1,
        slots: [null, null, null],
        timers: { ...state.timers, extraDays: state.timers.extraDays + BALANCE.stage2.delayDays },
        res: {
          ...state.res,
          cash: state.res.cash - BALANCE.stage2.delayCash,
          energy: Math.max(0, state.res.energy - BALANCE.stage2.delayEnergy),
        },
      }
      return { state: next, screen: 'game' }
    }
    case 'next':
      return { state: toStageN(state, false), screen: 'game' }
    case 'force':
      return { state: toStageN(state, true), screen: 'game' }
    case 'ending': {
      const rule = evaluateEnding(state, pack)
      return { state: { ...state, phase: 'ended', endingId: rule.id }, screen: 'ending', endingId: rule.id }
    }
  }
}

function toStageN(state: GameState, shaky: boolean): GameState {
  const nextStage = Math.min(state.stage + 1, BALANCE.maxStage) as StageId
  const flags = shaky
    ? [...new Set([...state.flags, 'shakyFoundation' as const])]
    : state.flags.filter((flag) => flag !== 'shakyFoundation')
  return {
    ...state,
    stage: nextStage,
    flags,
    learningsThisStage: 0,
    // 关间休整：进入下一关的前 3 天恢复加成且不抽随机事件（docs/02 §4.3）
    timers: {
      ...state.timers,
      shakyDays: shaky ? BALANCE.stage2.shakyDays : state.timers.shakyDays,
      restDays: BALANCE.stage2.restDays,
    },
    slots: [null, null, null],
  }
}
