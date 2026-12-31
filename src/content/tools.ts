import type { ToolSpec } from '../core/types'

/**
 * 工具（docs/05 §5.1，MVP 8 件）。
 * 纪律：效果一律为系数或阈值修正（进 ModSet），不给绝对值；至少 3 件带副作用。
 * 名称用通称，不使用现实公司名或 logo（docs/08 §6、docs/11 §4）。
 */
export const TOOLS: readonly ToolSpec[] = [
  { id: 'tl_ai_code', nameKey: 'tx.tool.aiCode', monthlyCost: 150, mods: { deliveryProgressMult: 1.15 } },
  { id: 'tl_llm_api', nameKey: 'tx.tool.llmApi', monthlyCost: 60, mods: { staffQualityAdd: 8 }, sideEffectKey: 'tx.tool.llmApi.overage' },
  { id: 'tl_design', nameKey: 'tx.tool.design', monthlyCost: 80, mods: { qualityAdd: 6 } },
  { id: 'tl_content', nameKey: 'tx.tool.content', monthlyCost: 20, mods: { contentTrafficMult: 1.2 } },
  {
    id: 'tl_sched',
    nameKey: 'tx.tool.sched',
    monthlyCost: 0,
    mods: { recoverAdd: 0.2, buildStaffEpAdd: 6 },
    sideEffectKey: 'tx.tool.sched.curve',
  },
  {
    id: 'tl_finance',
    nameKey: 'tx.tool.finance',
    monthlyCost: 30,
    mods: { compliancePerDay: 5 / 30, eventRiskMult: 0.7 },
  },
  { id: 'tl_crm', nameKey: 'tx.tool.crm', monthlyCost: 100, mods: { priceMult: 1.08 }, sideEffectKey: 'tx.tool.crm.habit' },
  { id: 'tl_server', nameKey: 'tx.tool.server', monthlyCost: 45, mods: { passiveIncomePerDay: 15 } },
]

export const TOOL_BY_ID = new Map(TOOLS.map((tool) => [tool.id, tool]))
