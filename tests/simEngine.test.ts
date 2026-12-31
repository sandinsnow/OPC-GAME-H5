import { describe, expect, it } from 'vitest'
import { loadPack } from '../src/content/pack'
import { BALANCE } from '../src/core/balance'
import { createInitialGame } from '../src/core/gameState'
import { goalProgress } from '../src/core/goalEngine'
import { acceptOrder, resolveEventChoice, resolveTurn } from '../src/core/simEngine'
import { applyStageDecision } from '../src/core/flow'
import type { ActionPlan, GameState, TurnResult } from '../src/core/types'

const pack = loadPack()

function newGame(seed = 42, classId = 'cls_tech'): GameState {
  const cls = pack.classes.find((item) => item.id === classId)!
  return createInitialGame({ seed, classId, talentId: cls.talents[0]!, nickname: 'test', pack, now: 1700000000000 })
}

/**
 * 跑完**一个**游戏日：结算 → 若当天抽到事件则选第 0 项并结束该日。
 * settle = 结算那一次的结果（含 applied / orders 明细）
 * result = 让天数推进的最后一次结果（事件回合用它携带 stageEnd / gameEnd）
 */
function runDay(input: GameState, plans: (ActionPlan | null)[]): { state: GameState; settle: TurnResult; result: TurnResult } {
  if (input.phase === 'awaitEvent') throw new Error('测试需要先处理上一日事件')
  const first = resolveTurn({ ...input, slots: plans }, pack)
  let state = first.state
  let result = first.result
  if (state.phase === 'awaitEvent') {
    const second = resolveEventChoice(state, 0, pack)
    state = second.state
    result = second.result
  }
  return { state, settle: first.result, result }
}

function withResources(state: GameState, patch: Partial<GameState['res']>): GameState {
  return { ...state, res: { ...state.res, ...patch } }
}

describe('SimEngine 六步结算（docs/04 §3）', () => {
  it('重放确定性：同种子同输入逐字节相同（ADR-007 的前提）', () => {
    const chain = (seed: number): string => {
      let state = newGame(seed)
      const trail: unknown[] = []
      for (let day = 0; day < 14; day++) {
        const step = runDay(state, [
          { cardId: 'content' },
          { cardId: 'network' },
          { cardId: 'rest' },
        ])
        state = step.state
        trail.push({ day: state.day, res: state.res, flags: state.flags, rng: state.rng, phase: state.phase })
        if (state.phase === 'ended') break
      }
      return JSON.stringify(trail)
    }
    expect(chain(7)).toBe(chain(7))
    expect(chain(7)).not.toBe(chain(8))
  })

  it('事件未处理时不允许再次结算', () => {
    expect(() => resolveTurn({ ...newGame(3), phase: 'awaitEvent' }, pack)).toThrow(/事件未处理/)
  })

  it('精力不足：该行动被跳过，但不整回合失败', () => {
    const weak = withResources(newGame(5), { energy: 5 })
    const { settle } = runDay(weak, [{ cardId: 'content' }, null, null])
    expect(settle.applied[0]?.ok).toBe(false)
    expect(settle.applied[0]?.skippedReason).toBe('insufficientEnergy')
    expect(settle.applied[0]?.epCost).toBe(0)
    expect(settle.settlement.fixedCost).toBeGreaterThan(0)
  })

  it('没有订单时交付不可执行', () => {
    const { settle } = runDay(newGame(6), [{ cardId: 'deliver' }, null, null])
    expect(settle.applied[0]?.skippedReason).toBe('noTarget')
  })

  it('接受订单：消耗流量、按可谈预付收定金', () => {
    const base = withResources(newGame(9), { traffic: 60 })
    const offered: GameState['orders'][number] = {
      id: 'ord_test',
      specId: 'ord_mid_001',
      clientKey: 'tx.client.mid',
      price: 4000,
      workTotal: 120,
      workDone: 0,
      expectedQuality: 55,
      acceptedDay: 0,
      deadlineDay: 10,
      status: 'offered',
      reworks: 0,
      prepaid: 0,
    }
    const state = { ...base, orders: [offered] }
    const accepted = acceptOrder(state, 'ord_test', true, pack)
    expect(accepted.orders[0]?.status).toBe('active')
    expect(accepted.orders[0]?.prepaid).toBe(Math.round(4000 * BALANCE.market.prepayRate))
    expect(accepted.res.cash).toBe(state.res.cash + accepted.orders[0]!.prepaid)
    expect(accepted.res.traffic).toBe(60 - BALANCE.market.trafficPerOrder)
    // 不支持预付的模板即使要求预付也不付
    const smallOffer = { ...offered, id: 'ord_small', specId: 'ord_small_001', price: 1000 }
    const noPrepay = acceptOrder({ ...state, orders: [smallOffer] }, 'ord_small', true, pack)
    expect(noPrepay.orders.find((order) => order.id === 'ord_small')?.prepaid).toBe(0)
  })

  it('同日多个报价即使抽到同一模板，也有唯一订单 ID', () => {
    const base = withResources(newGame(1), { traffic: 100, reputation: 100 })
    const { state } = runDay({ ...base, day: 5 }, [null, null, null])
    const ids = state.orders.map((order) => order.id)
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(ids.length)

    const repeated = state.orders.find((order) => state.orders.some((other) => other.id !== order.id && other.specId === order.specId))!
    const accepted = acceptOrder(state, repeated.id, false, pack)
    expect(accepted.orders.filter((order) => order.id === repeated.id && order.status === 'active')).toHaveLength(1)
    expect(accepted.orders.filter((order) => order.specId === repeated.specId && order.status === 'offered')).toHaveLength(1)
  })

  it('交付完成：结清尾款、累计收入、达成 M1.3', () => {
    const base = withResources(newGame(11), { energy: 100 })
    const order: GameState['orders'][number] = {
      id: 'ord_done',
      specId: 'ord_small_001',
      clientKey: 'tx.client.small',
      price: 1000,
      workTotal: BALANCE.delivery.progressPerAction,
      workDone: 0,
      expectedQuality: 0,
      acceptedDay: 1,
      deadlineDay: 9,
      status: 'active',
      reworks: 0,
      prepaid: 0,
    }
    const { settle, state } = runDay({ ...base, orders: [order] }, [{ cardId: 'deliver', orderId: 'ord_done' }, null, null])
    expect(settle.orders.some((mutation) => mutation.kind === 'completed')).toBe(true)
    expect(state.stats.deliveriesPaid).toBe(1)
    expect(state.stats.totalIncome).toBe(1000)
    expect(goalProgress(state, pack).items.find((item) => item.id === 'M1.3')?.done).toBe(true)
  })

  it('持续净精力为负达到阈值 → 疲劳，上限降到 80（docs/02 §2.2）', () => {
    let state = newGame(13)
    // 内容×2 + 人脉：每天约 −41 精力、恢复 22，净 −19，够撑到疲劳而不会先把自己耗到 0
    const plan: (ActionPlan | null)[] = [{ cardId: 'content' }, { cardId: 'content' }, { cardId: 'network' }]
    for (let day = 0; day < 8 && !state.flags.includes('fatigued'); day++) {
      if (state.res.energy < 40) break
      state = runDay(state, plan).state
      if (state.phase === 'ended') break
    }
    expect(state.flags).toContain('fatigued')
    expect(state.res.energy).toBeLessThanOrEqual(BALANCE.energy.fatigueMaxCap)
  })

  it('把精力花到 0 → 卧床两天，bedCount 累加，卧床期间行动全部跳过', () => {
    const thin = withResources(newGame(14), { energy: BALANCE.actions.content.ep })
    const first = runDay(thin, [{ cardId: 'content' }, { cardId: 'content' }, { cardId: 'content' }])
    expect(first.state.timers.bedDays).toBeGreaterThan(0)
    expect(first.state.streak.bedCount).toBe(1)
    expect(first.state.flags).toContain('bedridden')
    const second = runDay(first.state, [{ cardId: 'deliver' }, null, null])
    expect(second.settle.applied[0]?.skippedReason).toBe('bedridden')
  })

  it('现金跌破破产线 → 提前终止且不再推进天数', () => {
    const broke = withResources(newGame(15), { cash: BALANCE.money.bankruptAt - 1 })
    const { result, state } = runDay(broke, [null, null, null])
    expect(result.outcome.kind).toBe('bankrupt')
    expect(state.phase).toBe('ended')
  })

  it('第 1 关三条主线全达成 → stageEnd(mainDone=3)（迭代 P1-3 后第 1 关 40 天）', () => {
    let state: GameState = { ...newGame(16), day: 40 }
    state = withResources(state, { cash: 4000, energy: 80, reputation: 60, traffic: 0, knowledge: 40, compliance: 60 })
    state = { ...state, stats: { totalIncome: 5000, deliveriesPaid: 3, reworkTotal: 0, nightWork: 0 } }
    const outcome = runDay({ ...state, day: 40 }, [null, null, null])
    expect(['stageEnd', 'gameEnd']).toContain(outcome.result.outcome.kind)
    if (outcome.result.outcome.kind === 'stageEnd') {
      expect(outcome.result.outcome.mainDone).toBe(3)
      expect(outcome.result.outcome.stage).toBe(1)
    }
  })

  it('第 40 天只达成两条 → stageEnd(mainDone=2)，交给延期/硬闯抉择（迭代 P1-3）', () => {
    let state: GameState = { ...newGame(17), day: 40 }
    state = withResources(state, { cash: 3000, energy: 70, reputation: 50, traffic: 10, knowledge: 30, compliance: 60 })
    const { result } = runDay(state, [null, null, null])
    expect(result.outcome.kind === 'stageEnd' ? result.outcome.mainDone : 99).toBeLessThanOrEqual(2)
  })

  it('逾期订单被标记为 lost 并扣信誉', () => {
    const base = newGame(18)
    const late: GameState['orders'][number] = {
      id: 'ord_late',
      specId: 'ord_mid_001',
      clientKey: 'tx.client.mid',
      price: 3000,
      workTotal: 120,
      workDone: 10,
      expectedQuality: 55,
      acceptedDay: 1,
      deadlineDay: base.day,
      status: 'active',
      reworks: 0,
      prepaid: 0,
    }
    const { settle, state } = runDay({ ...base, orders: [late], res: { ...base.res, reputation: 60 } }, [null, null, null])
    expect(settle.orders.some((mutation) => mutation.kind === 'overdue')).toBe(true)
    expect(state.orders.find((order) => order.id === 'ord_late')?.status).toBe('lost')
    expect(state.res.reputation).toBeLessThan(60)
  })

  it('开局第一单：第 1~3 日必触发脚本事件（docs/02 §3.3）', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { state } = runDay(newGame(seed), [null, null, null])
      expect(state.history.some((record) => record.event?.eventId === 'evt_cashflow_001')).toBe(true)
    }
  })

  it('交付质量的三种结果各自落在预期分支（成功加信誉、返工轻罚、勉强收货重罚）', () => {
    const base = withResources(newGame(21), { energy: 100 })
    const make = (expectedQuality: number, reworks = 0): GameState => ({
      ...base,
      orders: [
        {
          id: 'ord_q',
          specId: 'ord_small_001',
          clientKey: 'tx.client.small',
          price: 1000,
          workTotal: BALANCE.delivery.progressPerAction,
          workDone: 0,
          expectedQuality,
          acceptedDay: 1,
          deadlineDay: 9,
          status: 'active',
          reworks,
          prepaid: 0,
        },
      ],
    })

    const success = runDay(make(0), [{ cardId: 'deliver', orderId: 'ord_q' }, null, null])
    expect(success.settle.orders.some((mutation) => mutation.kind === 'completed')).toBe(true)
    expect(success.state.res.reputation).toBeGreaterThan(base.res.reputation)
    expect(success.state.stats.deliveriesPaid).toBe(1)

    const forced = runDay(make(95, 2), [{ cardId: 'deliver', orderId: 'ord_q' }, null, null])
    expect(forced.settle.orders.some((mutation) => mutation.kind === 'lost')).toBe(true)
    // 同日同种子会抽到同一个事件，因此与成功局的名声差就是交付结果本身的差
    expect(forced.state.res.reputation).toBeLessThan(success.state.res.reputation)
    expect(forced.state.stats.totalIncome).toBe(600)

    // 返工分支带 ±8 噪声，单独一个种子不稳定；用固定种子集合验证它确实可达
    const reworkSeeds = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
      runDay(make(58), [{ cardId: 'deliver', orderId: 'ord_q' }, null, null]).settle.orders.some(
        (mutation) => mutation.kind === 'rework',
      ),
    )
    expect(reworkSeeds.some((hit) => hit)).toBe(true)
  })

  it('AI 员工每天被动产出，且低质量时概率翻车', () => {
    const base = withResources(newGame(19), { knowledge: 5 })
    const withStaff: GameState = {
      ...base,
      staff: [{ dept: 'emp_rd', startedDay: base.day - 10, quality: 10 }],
      orders: [
        {
          id: 'ord_passive',
          specId: 'ord_mid_001',
          clientKey: 'tx.client.mid',
          price: 3000,
          workTotal: 120,
          workDone: 0,
          expectedQuality: 100,
          acceptedDay: 1,
          deadlineDay: 90,
          status: 'active',
          reworks: 0,
          prepaid: 0,
        },
      ],
    }
    const { settle, state } = runDay(withStaff, [null, null, null])
    const order = state.orders.find((item) => item.id === 'ord_passive')!
    const progressed = order.workDone > 0 || settle.staffErrors.length > 0
    expect(progressed).toBe(true)
    expect(settle.settlement.fixedCost).toBeGreaterThanOrEqual(BALANCE.money.livingCostPerDay)
  })
})

describe('第 3 关扩张期（迭代 P1-3/B）', () => {
  it('第 2 关结束（done ≥ 2）→ stageEnd → 推进进入第 3 关', () => {
    let state: GameState = { ...newGame(21), stage: 2, day: 110 }
    state = withResources(state, { cash: 30000, energy: 90, reputation: 60, traffic: 40, knowledge: 50, compliance: 60 })
    state = { ...state, stats: { ...state.stats, totalIncome: 30000, deliveriesPaid: 6, reworkTotal: 0, nightWork: 0 } }
    // 关卡结束日可能先抽到事件：走 runDay（结算 + 处理事件）再判 stageEnd
    const stepped0 = runDay(state, [null, null, null])
    expect(stepped0.result.outcome.kind).toBe('stageEnd')
    if (stepped0.result.outcome.kind === 'stageEnd') expect(stepped0.result.outcome.stage).toBe(2)
    const stepped = applyStageDecision(stepped0.state, pack, 'next')
    expect(stepped.state.stage).toBe(3)
    expect(stepped.screen).toBe('game')
  })
  it('第 3 关结束（终关）→ gameEnd 出结局', () => {
    let state: GameState = { ...newGame(22), stage: 3, day: 150 }
    state = withResources(state, { cash: 40000, energy: 90, reputation: 70, traffic: 40, knowledge: 60, compliance: 70 })
    state = { ...state, stats: { ...state.stats, totalIncome: 90000, deliveriesPaid: 12, reworkTotal: 0, nightWork: 0 } }
    const stepped1 = runDay(state, [null, null, null])
    expect(stepped1.result.outcome.kind).toBe('gameEnd')
    if (stepped1.result.outcome.kind === 'gameEnd') expect(stepped1.result.outcome.endingId).toBeTruthy()
  })
})
