import { BALANCE } from './balance'
import type { EventEffects, ModSet, ResourceKey } from './types'

/** 纯公式集（docs/04 §4）。一函数一测试，输入输出全是数字，禁止副作用。 */

export const clamp = (min: number, max: number, v: number): number => (v < min ? min : v > max ? max : v)

export const priceCoef = (reputation: number, mods: ModSet): number =>
  (BALANCE.market.repBase + (clamp(0, 100, reputation) / 100) * BALANCE.market.repCoef) * mods.priceMult

/**
 * 流量换成订单机会的数量。倍率必须在除之前生效：否则 25 流量的内容职业
 * 无论怎么「更容易成单」都是 0 次机会（floor 把加成全部吃掉），天赋与职业修正双双失效。
 */
export const orderChanceCount = (traffic: number, mods: ModSet): number =>
  Math.min(
    BALANCE.market.maxOrdersPerDay,
    Math.floor((Math.max(0, traffic) * mods.orderChanceMult) / BALANCE.market.orderChanceDiv),
  )

export const trafficDecayed = (traffic: number, mods: ModSet): number =>
  Math.max(0, traffic) * clamp(0.5, 1.05, BALANCE.market.trafficDecay + mods.trafficDecayOverride)

export const staffQualityCap = (knowledge: number): number =>
  40 + clamp(0, 100, knowledge) * BALANCE.staff.qualityKnowledgeDiv

export const learnExpMult = (knowledge: number): number => 1 + clamp(0, 100, knowledge) / 200

export const contentKnowledgeMult = (knowledge: number): number => 1 + clamp(0, 100, knowledge) / 150

export const skillMult = (level: number): number => 1 + 0.1 * clamp(0, BALANCE.skill.maxLevel, level)

export const energyStateMult = (energy: number): number =>
  energy < BALANCE.energy.lowThreshold ? BALANCE.energy.lowOutputMult : 1

export interface QualityCtx {
  skillLevel: number
  toolQualityAdd: number
  staffQualityAdd: number
  knowledge: number
  energy: number
  fatigued: boolean
  shaky: boolean
  /** 归一化随机数（−1 ~ 1），由调用方注入以保持公式纯 */
  noise: number
}

export const qualityScore = (ctx: QualityCtx): number => {
  const raw =
    BALANCE.quality.base +
    BALANCE.quality.perSkillLevel * clamp(0, BALANCE.skill.maxLevel, ctx.skillLevel) +
    clamp(0, BALANCE.quality.toolMaxAdd, ctx.toolQualityAdd) +
    clamp(0, BALANCE.quality.staffMaxAdd, ctx.staffQualityAdd) +
    ctx.energy / BALANCE.quality.energyDivisor +
    (ctx.fatigued ? -BALANCE.energy.fatigueQualityPenalty : 0) +
    ctx.noise * BALANCE.quality.noise
  return clamp(0, 100, ctx.shaky ? raw * BALANCE.stage2.shakyMult : raw)
}

export interface DeliveryCtx {
  /** 来自技能 AI 编码的百分比加成（0.1 = +10%），由 SkillEffects 提供 */
  skillAdd: number
  mods: ModSet
  energy: number
  shaky: boolean
}

/** 单次「交付订单」行动推进的工作量 WP（docs/02 §3.2；员工加成在日末被动产出结算，docs/02 §6.3） */
export const deliveryProgress = (ctx: DeliveryCtx): number =>
  BALANCE.delivery.progressPerAction *
  (1 + ctx.skillAdd) *
  ctx.mods.deliveryProgressMult *
  energyStateMult(ctx.energy) *
  (ctx.shaky ? BALANCE.stage2.shakyMult : 1)

export const epCostOf = (baseEp: number, slot: number, mods: ModSet, epAdd: number): number => {
  const withMods = Math.max(0, baseEp + epAdd)
  return slot === 2 ? Math.round(withMods * BALANCE.energy.nightCostMult) : withMods
}

export const dayEnergyNet = (used: number, recovered: number): number => recovered - used

export const livingCost = (mods: ModSet): number => Math.max(0, BALANCE.money.livingCostPerDay + mods.livingCostAdd)

export const bankruptAt = (mods: ModSet): number => BALANCE.money.bankruptAt + mods.bankruptOverride

export const staffErrorChance = (quality: number): number =>
  Math.max(0, (BALANCE.staff.errorQualityThreshold - quality) / 100)

export const eventChance = (imbalance: number): number =>
  clamp(0.15, 0.75, BALANCE.event.baseChance + BALANCE.event.extraPerImbalance * clamp(0, BALANCE.event.maxImbalanceFactor, imbalance))

/** 状态转移：进入疲劳 / 维持 / 退出（docs/02 §2.2） */
export const fatigueNext = (
  negativeStreak: number,
  netEnergy: number,
  positiveStreak: number,
  currentlyFatigued: boolean,
): { fatigued: boolean; negativeStreak: number; positiveStreak: number } => {
  if (netEnergy < 0) {
    const neg = negativeStreak + 1
    const fatigued = currentlyFatigued || neg >= BALANCE.energy.fatigueAfterNegativeDays
    return { fatigued, negativeStreak: fatigued ? Math.max(neg, BALANCE.energy.fatigueAfterNegativeDays) : neg, positiveStreak: 0 }
  }
  const pos = positiveStreak + 1
  if (currentlyFatigued && pos >= BALANCE.energy.fatigueExitStreak) {
    return { fatigued: false, negativeStreak: 0, positiveStreak: 0 }
  }
  return { fatigued: currentlyFatigued, negativeStreak: 0, positiveStreak: pos }
}

export const energyCap = (fatigued: boolean): number => (fatigued ? BALANCE.energy.fatigueMaxCap : BALANCE.energy.max)

export const recoverAmount = (restUsed: boolean, nightWork: boolean): number => {
  const base = restUsed ? BALANCE.energy.restDayRecover : BALANCE.energy.baseRecover
  const afterNight = nightWork ? base - BALANCE.energy.nightNextDayPenalty : base
  return Math.max(0, Math.round(afterNight))
}

/** 效果数值安全网（ADR-006）：AI 可以写故事，不能写平衡 */
export const clampEffects = (effects: EventEffects): EventEffects => {
  const out: EventEffects = {}
  const keys: ResourceKey[] = ['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance']
  for (const k of keys) {
    const v = effects[k]
    if (v === undefined) continue
    const range = BALANCE.money.clamp[k] as readonly [number, number]
    out[k] = clamp(range[0], range[1], v)
  }
  return out
}

/** 资源应用后的合法区间（精力受疲劳上限约束，信誉/合规/知识 0~100） */
export const clampResource = (key: ResourceKey, value: number, cap: number): number => {
  switch (key) {
    case 'cash':
      return Math.round(value)
    case 'energy':
      return clamp(0, cap, value)
    case 'reputation':
    case 'knowledge':
    case 'compliance':
      return clamp(0, 100, value)
    case 'traffic':
      return Math.max(0, Math.round(value))
  }
}
