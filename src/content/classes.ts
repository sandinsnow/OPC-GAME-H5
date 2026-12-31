import { BALANCE } from '../core/balance'
import type { ClassSpec } from '../core/types'

/**
 * 职业与初始资源（docs/05 §4.1）。
 * 任何职业都必须能通关第 1 关（docs/01 AC-201b，由 pnpm sim 验证）。
 */
const base = { cash: BALANCE.money.startCash, energy: BALANCE.energy.max }

export const CLASSES: readonly ClassSpec[] = [
  {
    id: 'cls_tech',
    nameKey: 'tx.class.tech',
    start: { ...base, reputation: 45, traffic: 0, knowledge: 5, compliance: 55 },
    mods: { deliveryProgressMult: 1.1, contentTrafficMult: 0.9 },
    talents: ['ta_tech_1', 'ta_tech_2', 'ta_tech_3'],
  },
  {
    id: 'cls_design',
    nameKey: 'tx.class.design',
    start: { ...base, reputation: 55, traffic: 5, knowledge: 3, compliance: 60 },
    mods: { qualityAdd: 4, priceMult: 1.08, buildStaffEpAdd: 3 },
    talents: ['ta_design_1', 'ta_design_2', 'ta_design_3'],
  },
  {
    id: 'cls_content',
    nameKey: 'tx.class.content',
    start: { ...base, energy: 95, reputation: 50, traffic: 25, knowledge: 8, compliance: 60 },
    /**
     * 创作者最会「使唤」AI：同样的模型，它调出来的员工质量更高、返工更少。
     * 代价是粉丝客户预算低（报价 −8%）且不看细节（期望质量 −4）。
     */
    mods: { contentTrafficMult: 1.35, staffQualityAdd: 3, priceMult: 0.92, expectedQualityAdd: -4 },
    talents: ['ta_content_1', 'ta_content_2', 'ta_content_3'],
  },
  {
    id: 'cls_biz',
    nameKey: 'tx.class.biz',
    start: { ...base, reputation: 60, traffic: 15, knowledge: 0, compliance: 50 },
    mods: { priceMult: 1.15, learnEpAdd: 4, bigOrderRepReqAdd: -10, orderChanceMult: 1.25 },
    talents: ['ta_biz_1', 'ta_biz_2', 'ta_biz_3'],
  },
]

export const CLASS_BY_ID = new Map(CLASSES.map((spec) => [spec.id, spec]))
