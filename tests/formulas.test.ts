import { describe, expect, it } from 'vitest'
import { BALANCE } from '../src/core/balance'
import {
  bankruptAt,
  clamp,
  clampEffects,
  clampResource,
  contentKnowledgeMult,
  dayEnergyNet,
  deliveryProgress,
  energyCap,
  energyStateMult,
  epCostOf,
  eventChance,
  fatigueNext,
  learnExpMult,
  livingCost,
  orderChanceCount,
  priceCoef,
  qualityScore,
  recoverAmount,
  staffErrorChance,
  staffQualityCap,
  trafficDecayed,
} from '../src/core/formulas'
import { emptyMods } from '../src/core/gameState'

const mods = emptyMods()

describe('formulas（docs/04 §4，一函数一测试）', () => {
  it('报价系数：信誉 0 → 0.7，100 → 1.3，越界被夹住', () => {
    expect(priceCoef(0, mods)).toBeCloseTo(BALANCE.market.repBase, 5)
    expect(priceCoef(100, mods)).toBeCloseTo(BALANCE.market.repBase + BALANCE.market.repCoef, 5)
    expect(priceCoef(-50, mods)).toBeCloseTo(BALANCE.market.repBase, 5)
    expect(priceCoef(999, mods)).toBeCloseTo(BALANCE.market.repBase + BALANCE.market.repCoef, 5)
  })

  it('订单机会：流量 30/60/90 → 1/2/3，上限 3；转化倍率在取整前生效', () => {
    expect(orderChanceCount(0, mods)).toBe(0)
    expect(orderChanceCount(29, mods)).toBe(0)
    expect(orderChanceCount(30, mods)).toBe(1)
    expect(orderChanceCount(88, mods)).toBe(2)
    expect(orderChanceCount(999, mods)).toBe(BALANCE.market.maxOrdersPerDay)
    // 25 流量在 ×1.4 转化下必须真的多出一次机会，否则内容职业的天赋是空话
    expect(orderChanceCount(25, { ...mods, orderChanceMult: 1.4 })).toBe(1)
    expect(orderChanceCount(25, mods)).toBe(0)
  })

  it('流量衰减与覆写：默认 ×0.96，覆写为正表示衰减更慢', () => {
    expect(trafficDecayed(100, mods)).toBeCloseTo(96, 5)
    expect(trafficDecayed(100, { ...mods, trafficDecayOverride: 0.02 })).toBeCloseTo(98, 5)
    expect(trafficDecayed(-10, mods)).toBe(0)
  })

  it('知识资产决定员工质量上限与学习效率', () => {
    expect(staffQualityCap(0)).toBe(40)
    expect(staffQualityCap(100)).toBeCloseTo(100, 5)
    expect(learnExpMult(0)).toBe(1)
    expect(learnExpMult(100)).toBeCloseTo(1.5, 5)
    expect(contentKnowledgeMult(0)).toBe(1)
  })

  it('精力状态倍率：低于阈值打六折', () => {
    expect(energyStateMult(BALANCE.energy.lowThreshold)).toBe(1)
    expect(energyStateMult(BALANCE.energy.lowThreshold - 1)).toBe(BALANCE.energy.lowOutputMult)
  })

  it('晚间时段精力成本 ×1.25', () => {
    expect(epCostOf(20, 1, mods, 0)).toBe(20)
    expect(epCostOf(20, 2, mods, 0)).toBe(Math.round(20 * BALANCE.energy.nightCostMult))
    expect(epCostOf(20, 0, mods, -3)).toBe(17)
  })

  it('交付进度受技能、工具、精力、地基不稳影响', () => {
    const plain = deliveryProgress({ skillAdd: 0, mods, energy: 80, shaky: false })
    expect(plain).toBe(BALANCE.delivery.progressPerAction)
    expect(deliveryProgress({ skillAdd: 0.4, mods, energy: 80, shaky: false })).toBeCloseTo(plain * 1.4, 5)
    expect(deliveryProgress({ skillAdd: 0, mods, energy: 10, shaky: false })).toBeCloseTo(plain * BALANCE.energy.lowOutputMult, 5)
    expect(deliveryProgress({ skillAdd: 0, mods, energy: 80, shaky: true })).toBeCloseTo(plain * BALANCE.stage2.shakyMult, 5)
  })

  it('质量分被夹在 0~100，疲劳扣分，噪声可控', () => {
    const base = { skillLevel: 0, toolQualityAdd: 0, staffQualityAdd: 0, knowledge: 0, energy: 50, fatigued: false, shaky: false }
    const normal = qualityScore({ ...base, noise: 0 })
    expect(normal).toBeCloseTo(BALANCE.quality.base + 50 / BALANCE.quality.energyDivisor, 5)
    expect(qualityScore({ ...base, noise: 1 })).toBeGreaterThan(normal)
    expect(qualityScore({ ...base, noise: -1 })).toBeLessThan(normal)
    expect(qualityScore({ ...base, fatigued: true, noise: 0 })).toBeCloseTo(normal - BALANCE.energy.fatigueQualityPenalty, 5)
    expect(qualityScore({ ...base, skillLevel: 99, toolQualityAdd: 99, staffQualityAdd: 99, energy: 100, noise: 1 })).toBe(100)
    expect(qualityScore({ ...base, energy: 0, noise: -1, fatigued: true })).toBeGreaterThanOrEqual(0)
  })

  it('恢复量：休息日更高，熬夜日次日惩罚', () => {
    expect(recoverAmount(false, false)).toBe(BALANCE.energy.baseRecover)
    expect(recoverAmount(true, false)).toBe(BALANCE.energy.restDayRecover)
    expect(recoverAmount(false, true)).toBe(BALANCE.energy.baseRecover - BALANCE.energy.nightNextDayPenalty)
    expect(recoverAmount(true, true)).toBe(BALANCE.energy.restDayRecover - BALANCE.energy.nightNextDayPenalty)
    expect(dayEnergyNet(40, 25)).toBe(-15)
  })

  it('疲劳进入需连续 N 个负净精力日，退出需连续正净日', () => {
    let state = { fatigued: false, negativeStreak: 0, positiveStreak: 0 }
    for (let day = 0; day < BALANCE.energy.fatigueAfterNegativeDays - 1; day++) {
      state = fatigueNext(state.negativeStreak, -10, state.positiveStreak, state.fatigued)
      expect(state.fatigued).toBe(false)
    }
    state = fatigueNext(state.negativeStreak, -10, state.positiveStreak, state.fatigued)
    expect(state.fatigued).toBe(true)
    expect(energyCap(true)).toBe(BALANCE.energy.fatigueMaxCap)
    expect(energyCap(false)).toBe(BALANCE.energy.max)

    for (let day = 0; day < BALANCE.energy.fatigueExitStreak; day++) {
      state = fatigueNext(state.negativeStreak, 5, state.positiveStreak, state.fatigued)
    }
    expect(state.fatigued).toBe(false)
  })

  it('事件概率随失衡度上升并被夹住', () => {
    expect(eventChance(0)).toBe(BALANCE.event.baseChance)
    expect(eventChance(1)).toBeGreaterThan(eventChance(0))
    expect(eventChance(99)).toBeLessThanOrEqual(0.75)
  })

  it('员工出错率：质量 60 以上为 0，越低越容易翻车', () => {
    expect(staffErrorChance(60)).toBe(0)
    expect(staffErrorChance(100)).toBe(0)
    expect(staffErrorChance(30)).toBeCloseTo(0.3, 5)
    expect(staffErrorChance(-10)).toBeCloseTo(0.7, 5)
  })

  it('破产线与生活费可被天赋改写', () => {
    expect(bankruptAt(mods)).toBe(BALANCE.money.bankruptAt)
    expect(bankruptAt({ ...mods, bankruptOverride: -2000 })).toBe(BALANCE.money.bankruptAt - 2000)
    expect(livingCost(mods)).toBe(BALANCE.money.livingCostPerDay)
    expect(livingCost({ ...mods, livingCostAdd: -30 })).toBe(BALANCE.money.livingCostPerDay - 30)
  })

  it('效果安全网把越界数值夹回区间（ADR-006）', () => {
    const clamped = clampEffects({ cash: -1_000_000, energy: 999, reputation: -50, traffic: 1000, knowledge: -20, compliance: 90 })
    expect(clamped.cash).toBe(-3000)
    expect(clamped.energy).toBe(25)
    expect(clamped.reputation).toBe(-10)
    expect(clamped.traffic).toBe(60)
    expect(clamped.knowledge).toBe(-5)
    expect(clamped.compliance).toBe(10)
    expect(clampEffects({})).toEqual({})
  })

  it('资源写入时的合法区间：现金取整、精力受上限、比例资源 0~100', () => {
    expect(clampResource('cash', 1234.9, 100)).toBe(1235)
    expect(clampResource('energy', 130, 80)).toBe(80)
    expect(clampResource('energy', -5, 100)).toBe(0)
    expect(clampResource('reputation', 140, 100)).toBe(100)
    expect(clampResource('traffic', -3, 100)).toBe(0)
    expect(clampResource('knowledge', 100.4, 100)).toBe(100)
  })

  it('clamp 自身', () => {
    expect(clamp(0, 10, -3)).toBe(0)
    expect(clamp(0, 10, 30)).toBe(10)
    expect(clamp(0, 10, 5)).toBe(5)
  })
})
