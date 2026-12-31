import type { TalentSpec } from '../core/types'

/**
 * 天赋（docs/05 §4.2，每职业 3 选 1）。
 * 文本必须量化（docs/01 AC-202a），因此每条 descKey 的文案与这里的 mods 数值一一对应，
 * 改数值必须改文案，content-check 会检查两者是否同时变更。
 */
export const TALENTS: readonly TalentSpec[] = [
  {
    id: 'ta_tech_1',
    classId: 'cls_tech',
    nameKey: 'tx.talent.tech1',
    descKey: 'tx.talent.tech1.desc',
    mods: { deliveryProgressMult: 1.1, trafficDecayOverride: 0.01 },
  },
  {
    id: 'ta_tech_2',
    classId: 'cls_tech',
    nameKey: 'tx.talent.tech2',
    descKey: 'tx.talent.tech2.desc',
    mods: { deliverEpAdd: -3, staffQualityAdd: 5, upkeepMult: 1.25 },
  },
  {
    id: 'ta_tech_3',
    classId: 'cls_tech',
    nameKey: 'tx.talent.tech3',
    descKey: 'tx.talent.tech3.desc',
    mods: { expectedQualityAdd: -8, priceMult: 0.9 },
  },
  {
    id: 'ta_design_1',
    classId: 'cls_design',
    nameKey: 'tx.talent.design1',
    descKey: 'tx.talent.design1.desc',
    mods: { contentTrafficMult: 1.25, qualityAdd: 3 },
  },
  {
    id: 'ta_design_2',
    classId: 'cls_design',
    nameKey: 'tx.talent.design2',
    descKey: 'tx.talent.design2.desc',
    mods: { qualityAdd: 8, deliveryProgressMult: 0.9 },
  },
  {
    id: 'ta_design_3',
    classId: 'cls_design',
    nameKey: 'tx.talent.design3',
    descKey: 'tx.talent.design3.desc',
    mods: { priceMult: 1.05, bigOrderRepReqAdd: -5 },
  },
  {
    id: 'ta_content_1',
    classId: 'cls_content',
    nameKey: 'tx.talent.content1',
    descKey: 'tx.talent.content1.desc',
    mods: { contentEpAdd: -4 },
  },
  {
    id: 'ta_content_2',
    classId: 'cls_content',
    nameKey: 'tx.talent.content2',
    descKey: 'tx.talent.content2.desc',
    mods: { trafficDecayOverride: 0.02 },
    start: { traffic: 20 },
  },
  {
    id: 'ta_content_3',
    classId: 'cls_content',
    nameKey: 'tx.talent.content3',
    descKey: 'tx.talent.content3.desc',
    mods: { orderChanceMult: 1.4, expectedQualityAdd: -6 },
  },
  {
    id: 'ta_biz_1',
    classId: 'cls_biz',
    nameKey: 'tx.talent.biz1',
    descKey: 'tx.talent.biz1.desc',
    mods: { networkRepAdd: 2 },
  },
  {
    id: 'ta_biz_2',
    classId: 'cls_biz',
    nameKey: 'tx.talent.biz2',
    descKey: 'tx.talent.biz2.desc',
    mods: { bankruptOverride: -2000, livingCostAdd: -30 },
  },
  {
    id: 'ta_biz_3',
    classId: 'cls_biz',
    nameKey: 'tx.talent.biz3',
    descKey: 'tx.talent.biz3.desc',
    mods: { orderChanceMult: 1.3, expectedQualityAdd: -3 },
  },
]

export const TALENT_BY_ID = new Map(TALENTS.map((talent) => [talent.id, talent]))
