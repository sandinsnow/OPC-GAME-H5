import type { SkillSpec } from '../core/types'

/** 技能（docs/05 §5.2，MVP 4 项）。perLevel 为「每级带来的百分比/点数加成」，由 SkillEffects 换算。 */
export const SKILLS: readonly SkillSpec[] = [
  { id: 'sk_prompt', nameKey: 'tx.skill.prompt', affects: 'staffQuality', perLevel: 5, learnCostCash: 0 },
  { id: 'sk_code', nameKey: 'tx.skill.code', affects: 'delivery', perLevel: 0.1, learnCostCash: 300 },
  { id: 'sk_content', nameKey: 'tx.skill.content', affects: 'content', perLevel: 0.15, learnCostCash: 0 },
  { id: 'sk_sales', nameKey: 'tx.skill.sales', affects: 'price', perLevel: 0.05, learnCostCash: 600 },
]

export const SKILL_BY_ID = new Map(SKILLS.map((skill) => [skill.id, skill]))
