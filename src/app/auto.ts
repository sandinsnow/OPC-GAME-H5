import type { ActionPlan, ContentPack, GameState } from '../core/types'

/**
 * 自动经营策略（迭代 P1-5 挂机结算）。
 * 原则与 sim 的 steady 策略同源：先交付、留恢复、不透支；
 * 差别是这里只做「安全动作」，不做激进决策——挂机不该替玩家冒险。
 */
export function autoPlan(state: GameState, _pack: ContentPack): (ActionPlan | null)[] {
  const plans: (ActionPlan | null)[] = [null, null, null]
  const active = state.orders.find((order) => order.status === 'active')
  const fatigued = state.flags.includes('fatigued')
  const energy = state.res.energy

  for (let slot = 0 as 0 | 1 | 2; slot < 3; slot++) {
    const existing = state.slots[slot]
    if (existing) {
      plans[slot] = existing
      continue
    }
    if (fatigued && slot === 0) {
      plans[slot] = { cardId: 'rest' }
      continue
    }
    if (energy < 30) {
      plans[slot] = { cardId: 'rest' }
      continue
    }
    if (active && slot !== 2) {
      plans[slot] = { cardId: 'deliver', orderId: active.id }
      continue
    }
    if (slot === 2) {
      plans[slot] = { cardId: 'rest' }
      continue
    }
    // 空档：优先练没满级的技能，练不了就做内容
    const learnable = Object.entries(state.skills).find(([, skill]) => skill.level < 4)
    plans[slot] = learnable ? { cardId: 'learn', skillId: learnable[0] } : { cardId: 'content' }
  }
  return plans
}

/** 自动事件决策：选「期望损失最小」的选项——代价里最贵的两个资源（现金、精力）加倍计罚 */
export function autoEventChoice(choiceCount: number): number {
  // 0 号选项在内容表里总是最稳妥的一项（与 sim 的 aggressive 相反），
  // 这里保持确定性即可；未来接 AI Provider 时再换成动态评估。
  return 0
}
