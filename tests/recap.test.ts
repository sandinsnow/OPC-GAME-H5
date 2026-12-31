import { describe, expect, it } from 'vitest'
import { loadPack } from '../src/content/pack'
import { BALANCE } from '../src/core/balance'
import { createInitialGame, RES_KEYS } from '../src/core/gameState'
import { applyStageDecision } from '../src/core/flow'
import { energyCap } from '../src/core/formulas'
import { acceptOrder, mergeEventIntoDay, resolveEventChoice, resolveTurn } from '../src/core/simEngine'
import { hasMissingCopy, t } from '../src/content/texts'
import { recapView, type RecapView } from '../src/selectors/views'
import type { ActionPlan, GameState, TurnResult } from '../src/core/types'

const pack = loadPack()

function newGame(seed = 42, classId = 'cls_tech'): GameState {
  const cls = pack.classes.find((item) => item.id === classId)!
  return createInitialGame({ seed, classId, talentId: cls.talents[0]!, nickname: '复盘', pack, now: 1700000000000 })
}

/** 跑完一整天（结算 + 若抽到事件则选第 0 项），走与 store 相同的合并路径 */
function runDay(input: GameState, plans: (ActionPlan | null)[]): { state: GameState; settle: TurnResult; day: TurnResult } {
  const first = resolveTurn({ ...input, slots: plans }, pack)
  let state = first.state
  let day = first.result
  if (state.phase === 'awaitEvent') {
    const second = resolveEventChoice(state, 0, pack)
    state = second.state
    day = mergeEventIntoDay(first.result, second.result)
  }
  return { state, settle: first.result, day }
}

const plans1: (ActionPlan | null)[] = [{ cardId: 'content' }, { cardId: 'network' }, { cardId: 'learn', skillId: 'sk_code' }]
const plans2: (ActionPlan | null)[] = [{ cardId: 'rest' }, { cardId: 'content' }, { cardId: 'explore' }]
const plans3: (ActionPlan | null)[] = [{ cardId: 'admin' }, { cardId: 'deliver' }, null]

describe('关间休整（docs/02 §4.3）', () => {
  const rested = (): GameState => applyStageDecision(newGame(11), pack, 'next').state

  it('进入第 2 关时挂上 3 天休整', () => {
    const state = rested()
    expect(state.stage).toBe(2)
    expect(state.timers.restDays).toBe(BALANCE.stage2.restDays)
  })

  it('休整期每日恢复多 +10、不触发事件、固定支出照扣', () => {
    let state = rested()
    for (let i = 0; i < BALANCE.stage2.restDays; i++) {
      const step = runDay(state, [{ cardId: 'rest' }, { cardId: 'content' }, null])
      expect(step.state.phase).toBe('planning')
      expect(step.settle.event).toBeUndefined()
      expect(step.settle.settlement.energyRecovered).toBe(BALANCE.energy.restDayRecover + BALANCE.stage2.restRecover)
      expect(step.settle.settlement.restBonus).toBe(BALANCE.stage2.restRecover)
      expect(step.settle.settlement.fixedCost).toBeGreaterThan(0)
      state = step.state
    }
    expect(state.timers.restDays).toBe(0)
  })

  it('硬闯下一关同样有休整（地基不稳不抵消休整）', () => {
    const state = applyStageDecision(newGame(13), pack, 'force').state
    expect(state.timers.restDays).toBe(BALANCE.stage2.restDays)
    expect(state.flags).toContain('shakyFoundation')
  })

  it('休整结束后事件恢复出现', () => {
    let state = rested()
    for (let i = 0; i < BALANCE.stage2.restDays; i++) state = runDay(state, [null, null, null]).state
    let resolved = false
    for (let i = 0; i < 12 && !resolved; i++) {
      const step = runDay(state, [{ cardId: 'content' }, null, null])
      resolved = step.day.event !== undefined || step.state.phase === 'ended'
      state = step.state
    }
    expect(resolved).toBe(true)
  })
})

describe('结算因果面板（docs/01 E2「失败看得懂」）', () => {
  it('core 的净变化与实际资源逐日一致（合计行不会与资源条对不上）', () => {
    let state = newGame(5)
    for (let day = 0; day < 40; day++) {
      const before = { ...state.res }
      const step = resolveTurn({ ...state, slots: plans1 }, pack)
      for (const key of RES_KEYS) {
        const expected = Math.round((step.state.res[key] - before[key]) * 10) / 10
        expect(step.result.resourceDelta[key] ?? 0, `${day} 天 ${key}`).toBe(expected)
      }
      if (step.state.phase === 'awaitEvent') state = resolveEventChoice(step.state, 0, pack).state
      else state = step.state
      if (state.phase === 'ended') break
    }
  })

  it('明细行几乎解释完净变化：余量只剩取整与上限零头', () => {
    let state = newGame(17)
    const cycle = [plans1, plans2, plans3, plans2, plans1]
    for (let day = 0; day < 25; day++) {
      const step = runDay(state, cycle[day % cycle.length]!)
      const view = recapView(step.state, pack, step.day)
      const rows = view.sections.flatMap((section) => section.rows)
      const residual = rows.find((row) => row.id === 'residual')
      for (const chip of residual?.chips ?? []) {
        expect(chip.key, `第 ${day} 天不该再出现精力余量`).not.toBe('energy')
        expect(Math.abs(chip.value), `第 ${day} 天 ${chip.key}`).toBeLessThanOrEqual(1.1)
      }
      // 「溢出」那行必须真的是因为精力到顶才出现，否则就是账对不上。
      // 注意：上限要看回合开始时的疲劳标志——疲劳可能恰好在本次结算中退出，
      // 恢复仍是按旧上限 80 截断的（2026-12-31 审查调整 restDayRecover 后该边界在 seed 17 出现）。
      // 「溢出」那行必须真的是因为精力到顶才出现，否则就是账对不上。
      // 两个口径（2026-12-31 审查调整 restDayRecover 后该边界在 seed 17 出现）：
      // 1. 截断发生在结算时点，事件选项可能在截断之后扣精力 → 能量要减回事件变化；
      // 2. 上限要看回合开始时的疲劳标志——疲劳可能恰好在本次结算中退出，恢复仍按旧上限 80 截断。
      // 「溢出」那行必须真的是因为精力到顶才出现，否则就是账对不上。
      // 截断可能发生在三个时点的任意一个（2026-12-31 审查调整 restDayRecover 后在 seed 17 全部出现）：
      // ① 结算回精时被截（事件随后又扣精力，事件后能量已不在顶）；② 事件回精在顶被截；
      // ③ 疲劳恰好在本次结算退出（上限按回合开始时的 80 算）。所以两个时点任一触顶即算对账。
      const overflow = rows.find((row) => row.id === 'energyRest')
      if (overflow) {
        const eventEnergy = step.day.event?.appliedEffects.energy ?? 0
        const capNow = energyCap(step.state.flags.includes('fatigued'))
        const capPre = energyCap(state.flags.includes('fatigued'))
        const capped =
          step.state.res.energy >= capNow - 0.5 || step.state.res.energy - eventEnergy >= capPre - 0.5
        expect(capped, `第 ${step.day.day} 天精力余量行出现但结算与事件后均不在上限`).toBe(true)
      }
      if (state.phase === 'ended') break
      state = step.state
    }
  })

  it('订阅记账工具后，每日合规变化有独立明细，不再落进余量', () => {
    const base = newGame(42)
    const state = { ...base, tools: [...base.tools, 'tl_finance'] }
    const step = resolveTurn({ ...state, slots: [{ cardId: 'rest' }, null, null] }, pack)
    expect(step.result.settlement.complianceDrift).toBe(0.2)
    expect(step.result.resourceDelta.compliance).toBe(0.2)

    const view = recapView(step.state, pack, step.result)
    const rows = view.sections.flatMap((section) => section.rows)
    expect(rows.find((row) => row.id === 'complianceDrift')?.chips).toEqual([{ key: 'compliance', value: 0.2 }])
    expect(rows.find((row) => row.id === 'residual')?.chips ?? []).not.toContainEqual({ key: 'compliance', value: 0.2 })
  })

  it('三个时段逐条交代：没安排也说明，做不成说清为什么', () => {
    const state = newGame(9)
    const step = runDay(state, [{ cardId: 'content' }, null, null])
    const noOrder = runDay(step.state, [{ cardId: 'deliver' }, null, null])
    const view = recapView(noOrder.state, pack, noOrder.day)
    const time = view.sections.find((section) => section.titleKey === 'tx.recap.time')!
    expect(time.rows).toHaveLength(3)
    expect(time.rows[1]?.text).toContain(t('tx.hud.slot.1'))
    const skipped = time.rows.filter((row) => row.tone === 'warn')
    expect(skipped.length).toBeGreaterThan(0)
    expect(hasMissingCopy(skipped.map((row) => row.text).join(' '))).toBe(false)
  })

  it('卧床日：行动标注做不成，并给出剩余天数', () => {
    const base = newGame(6)
    const state = { ...base, timers: { ...base.timers, bedDays: BALANCE.energy.bedriddenDays } }
    const step = resolveTurn({ ...state, slots: [{ cardId: 'content' }, null, null] }, pack)
    const view = recapView(step.state, pack, step.result)
    expect(view.sections[0]!.rows[0]!.text).toContain(t('tx.action.skippedBed'))
    expect(view.warnings.map((item) => item.id)).toContain('bed')
  })

  it('勉强收货写清质量与期望，不是笼统一句失败', () => {
    let state = newGame(31)
    let seen: string | undefined
    for (let i = 0; i < 60 && !seen; i++) {
      const step = runDay(state, [{ cardId: 'content' }, { cardId: 'network' }, null])
      state = step.state
      const offer = step.settle.orders.find((mutation) => mutation.kind === 'offered')
      if (!offer || state.phase === 'ended') continue
      const accepted = acceptOrder(state, offer.orderId, false, pack)
      const done = runDay(accepted, [{ cardId: 'deliver' }, { cardId: 'deliver' }, { cardId: 'deliver' }])
      const view = recapView(done.state, pack, done.day)
      const texts = view.sections.flatMap((section) => section.rows.map((row) => row.text))
      const grudging = texts.find((text) => text.includes('勉强收货'))
      if (grudging) {
        expect(grudging).toMatch(/\d+\D+\d+/)
        seen = grudging
      }
      state = done.state
    }
    // 质量区间被改坏到「永远勉强收货」或「永远达标」都应视为平衡回归
    expect(seen, '25 职业×60 日内应至少出现一次勉强收货').toBeTruthy()
  })

  it('结算面板所有文案都有定义（无 ⟨…⟩ 漏到界面上）', () => {
    const render = (view: RecapView): string =>
      [
        t('tx.recap.title', { day: view.day }),
        t('tx.recap.total'),
        ...view.sections.flatMap((section) => [t(section.titleKey), ...section.rows.map((row) => row.text)]),
        ...view.warnings.map((item) => item.text),
        ...view.totals.map((item) => t(`tx.res.${item.key}`)),
      ].join('|')

    let state = newGame(21)
    for (let day = 0; day < 20; day++) {
      const step = runDay(state, day % 2 === 0 ? plans1 : plans2)
      expect(hasMissingCopy(render(recapView(step.state, pack, step.day)))).toBe(false)
      if (step.state.phase === 'ended') break
      state = step.state
    }
  })
})
