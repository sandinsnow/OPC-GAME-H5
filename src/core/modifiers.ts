import { ZERO_MODS } from './balance'
import type { ClassSpec, ModDelta, ModSet, SkillSpec, TalentSpec, ToolSpec } from './types'

/**
 * ModSet 是所有倍率/阈率的唯一汇聚点（docs/04 §4）。
 * 约定：以 `Mult` 结尾的键做乘法累积，其余做加法累积。新机制只往这里加条目，不改公式本体。
 */
const isMultKey = (key: string): boolean => key.endsWith('Mult')

export function emptyMods(): ModDelta {
  return { ...ZERO_MODS }
}

export function mergeMods(base: ModDelta, part?: Partial<ModDelta>): ModDelta {
  if (!part) return base
  const out: ModDelta = { ...base }
  for (const [key, value] of Object.entries(part) as [keyof ModDelta, number | undefined][]) {
    if (value === undefined) continue
    out[key] = isMultKey(key) ? out[key] * value : out[key] + value
  }
  return out
}

export function composeMods(...parts: (Partial<ModDelta> | undefined)[]): ModDelta {
  return parts.reduce<ModDelta>((acc, part) => mergeMods(acc, part), emptyMods())
}

/** 技能不产出倍率，而是「按等级的百分比加成」，由子系统各自换算 */
export interface SkillEffects {
  delivery: number
  content: number
  price: number
  staffQuality: number
}

export const EMPTY_SKILL_EFFECTS: SkillEffects = { delivery: 0, content: 0, price: 0, staffQuality: 0 }

export function skillEffectsOf(
  levels: Record<string, { level: number }>,
  specs: readonly SkillSpec[],
): SkillEffects {
  const out: SkillEffects = { ...EMPTY_SKILL_EFFECTS }
  for (const spec of specs) {
    const level = levels[spec.id]?.level ?? 0
    if (level <= 0) continue
    out[spec.affects] += spec.perLevel * level
  }
  return out
}

export function skillLevel(levels: Record<string, { level: number }>, id: string): number {
  return levels[id]?.level ?? 0
}

export interface ModSource {
  classSpec?: ClassSpec
  talent?: TalentSpec
  tools: ToolSpec[]
}

/** 由职业 + 天赋 + 已订阅工具组成当前生效修正表（调试面板 FR-1004 直接打印它） */
export function modsFromSource(src: ModSource): ModSet {
  return composeMods(src.classSpec?.mods, src.talent?.mods, ...src.tools.map((tool) => tool.mods))
}

export const MOD_PART_LABEL: Record<string, string> = {
  deliveryProgressMult: 'tx.mod.delivery',
  contentTrafficMult: 'tx.mod.content',
  priceMult: 'tx.mod.price',
  qualityAdd: 'tx.mod.quality',
  learnEpAdd: 'tx.mod.learnEp',
  buildStaffEpAdd: 'tx.mod.buildEp',
  networkRepAdd: 'tx.mod.rep',
  staffQualityAdd: 'tx.mod.staffQuality',
  upkeepMult: 'tx.mod.upkeep',
  trafficDecayOverride: 'tx.mod.decay',
  bankruptOverride: 'tx.mod.bankrupt',
  livingCostAdd: 'tx.mod.living',
  bigOrderRepReqAdd: 'tx.mod.bigOrder',
  eventRiskMult: 'tx.mod.risk',
  recoverAdd: 'tx.mod.recover',
  compliancePerDay: 'tx.mod.compliance',
  passiveIncomePerDay: 'tx.mod.passive',
}
