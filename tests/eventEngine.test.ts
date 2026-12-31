import { describe, expect, it } from 'vitest'
import { loadPack } from '../src/content/pack'
import { BALANCE } from '../src/core/balance'
import { createInitialGame } from '../src/core/gameState'
import { applyChoice, drawEvent, imbalanceScore, matchesCondition, previewHints } from '../src/core/eventEngine'
import { createRng, seedRng } from '../src/core/rng'
import type { GameState } from '../src/core/types'

const pack = loadPack()

function state(seed: number, patch?: (s: GameState) => GameState): GameState {
  const cls = pack.classes[0]!
  const base = createInitialGame({ seed, classId: cls.id, talentId: cls.talents[0]!, nickname: 't', pack, now: 0 })
  return patch ? patch(base) : base
}

function drawCount(seed: number, source: GameState, runs: number, day: number): Map<string, number> {
  let rng = createRng(seedRng(seed))
  const counts = new Map<string, number>()
  for (let i = 0; i < runs; i++) {
    // 每次重放同一个 rng 序列，保证冷却/一次性状态不影响「可选集合」的观测
    rng = createRng(rng.export())
    const drawn = drawEvent({ state: { ...source, day }, pack, rng, day })
    if (!drawn) continue
    counts.set(drawn.event.id, (counts.get(drawn.event.id) ?? 0) + 1)
  }
  return counts
}

describe('EventEngine（docs/04 §5）', () => {
  it('开局脚本事件优先，且用过后不再出现', () => {
    const fresh = state(1)
    const first = drawEvent({ state: fresh, pack, rng: createRng(seedRng(2)), day: 2 })
    expect(first?.event.id).toBe('evt_cashflow_001')
    const used: GameState = { ...fresh, eventState: { ...fresh.eventState, usedOnce: ['evt_cashflow_001'] } }
    const second = drawEvent({ state: used, pack, rng: createRng(seedRng(2)), day: 2 })
    expect(second?.event.id).not.toBe('evt_cashflow_001')
  })

  it('保底：连续两天无事件后第三天必触发（对所有种子成立）', () => {
    for (let seed = 0; seed < 200; seed++) {
      const quiet: GameState = { ...state(seed), streak: { ...state(seed).streak, quietDays: BALANCE.event.guaranteedAfterQuietDays } }
      const drawn = drawEvent({ state: quiet, pack, rng: createRng(seedRng(seed * 31 + 7)), day: quiet.day })
      expect(drawn).not.toBeNull()
    }
  })

  it('条件不满足的事件永不出现', () => {
    const rich = state(3, (s) => ({ ...s, res: { ...s.res, cash: 9000 }, stats: { ...s.stats, totalIncome: 9000 } }))
    for (let seed = 0; seed < 60; seed++) {
      const drawn = drawEvent({ state: rich, pack, rng: createRng(seedRng(seed)), day: 10 })
      if (!drawn) continue
      expect(matchesCondition(rich, drawn.event)).toBe(true)
    }
    expect(matchesCondition(rich, pack.events.find((event) => event.id === 'evt_cashflow_003')!)).toBe(false)
  })

  it('冷却期内不重复抽取同一事件', () => {
    const cooled: GameState = {
      ...state(4),
      eventState: { usedOnce: [], lastUsedDay: { evt_hlt_004: 8 }, recent: [] },
    }
    for (let seed = 0; seed < 40; seed++) {
      const drawn = drawEvent({ state: { ...cooled, day: 12 }, pack, rng: createRng(seedRng(seed)), day: 12 })
      expect(drawn?.event.id).not.toBe('evt_hlt_004')
    }
  })

  it('失衡状态会把「健康透支」推高（把坏习惯变成内容）', () => {
    const balanced = state(5)
    const burned = state(5, (s) => ({ ...s, streak: { ...s.streak, lateNights: 6 }, res: { ...s.res, energy: 20 } }))
    expect(imbalanceScore(burned)).toBeGreaterThan(imbalanceScore(balanced))
    const share = (counts: Map<string, number>, tag: string): number => {
      let hit = 0
      let total = 0
      for (const [id, n] of counts) {
        const event = pack.events.find((item) => item.id === id)
        if (!event) continue
        total += n
        if (event.tag === tag) hit += n
      }
      return total === 0 ? 0 : hit / total
    }
    const a = share(drawCount(9, balanced, 400, 22), '健康透支')
    const b = share(drawCount(9, burned, 400, 22), '健康透支')
    expect(b).toBeGreaterThan(a)
    expect(b).toBeGreaterThan(0)
  })

  it('选项效果被夹进合法区间，且精力不超过当前上限', () => {
    const event = pack.events.find((item) => item.id === 'evt_hlt_004')!
    const low = state(6, (s) => ({ ...s, res: { ...s.res, energy: 8 }, flags: ['fatigued'] }))
    const { state: next, resolved } = applyChoice(low, event, 0, createRng(seedRng(11)))
    expect(next.res.energy).toBeGreaterThanOrEqual(0)
    expect(next.res.energy).toBeLessThanOrEqual(BALANCE.energy.fatigueMaxCap)
    expect(resolved.feedback.length).toBeGreaterThan(0)
  })

  it('近期选择记忆有条数上限（docs/04 §5）', () => {
    let current = state(7)
    const event = pack.events.find((item) => item.id === 'evt_cashflow_001')!
    for (let i = 0; i < BALANCE.event.recentChoiceMemory + 6; i++) {
      current = applyChoice(current, event, 0, createRng(seedRng(i))).state
    }
    expect(current.eventState.recent.length).toBe(BALANCE.event.recentChoiceMemory)
  })

  it('预估提示标注风险选项，UI 可据此显示「不一定」', () => {
    const risky = pack.events.find((item) => item.choices.some((choice) => choice.risk !== undefined))!
    const withRisk = state(8, (s) => ({ ...s, pendingEvent: { event: risky, preview: previewHints(risky) } }))
    const hints = previewHints(risky)
    expect(hints.hasRisk).toBe(true)
    expect(hints.hints).toHaveLength(risky.choices.length)
    expect(withRisk.pendingEvent?.preview.hasRisk).toBe(true)
  })
})

describe('连锁事件（迭代 P1-2）', () => {
  const chainSource = state(1, (s) => ({
    ...s,
    pendingEvent: { event: pack.events.find((e) => e.id === 'evt_chain_001')!, preview: { hints: [], hasRisk: false } },
  }))

  it('resolveEventChoice 选带 chain 的选项 → timers.followUp 挂上目标与到期日', async () => {
    const { resolveEventChoice } = await import('../src/core/simEngine')
    const out = resolveEventChoice(chainSource, 0, pack) // 选项 0 带 chain → evt_chain_002
    expect(out.state.timers.followUp).toEqual({ eventId: 'evt_chain_002', dueDay: chainSource.day + 3 })
  })

  it('到期日强制触发连锁事件，优先级高于脚本与随机', () => {
    const due = state(1, (s) => ({ ...s, timers: { ...s.timers, followUp: { eventId: 'evt_chain_002', dueDay: 3 } } }))
    const drawn = drawEvent({ state: due, pack, rng: createRng(seedRng(9)), day: 3 })
    expect(drawn?.event.id).toBe('evt_chain_002')
    // 未到期不触发
    const notDue = { ...due, timers: { ...due.timers, followUp: { eventId: 'evt_chain_002', dueDay: 9 } } }
    const early = drawEvent({ state: notDue, pack, rng: createRng(seedRng(9)), day: 3 })
    expect(early?.event.id).not.toBe('evt_chain_002')
  })

  it('内容包校验：所有 chain 目标存在、delayDays 在 1~10', () => {
    const ids = new Set(pack.events.map((e) => e.id))
    for (const event of pack.events) {
      for (const choice of event.choices) {
        if (choice.chain) {
          expect(ids.has(choice.chain.eventId), `${event.id} → ${choice.chain.eventId}`).toBe(true)
          expect(choice.chain.delayDays).toBeGreaterThanOrEqual(1)
          expect(choice.chain.delayDays).toBeLessThanOrEqual(10)
        }
      }
    }
  })
})
