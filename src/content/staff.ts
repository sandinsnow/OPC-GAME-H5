import type { StaffDeptSpec } from '../core/types'

/**
 * AI 员工部门（docs/05 §6，MVP 3 个）。
 * 客服部 emp_cs 与调度部 emp_disp 属完整版（P2），不在 MVP 内容包内。
 */
export const STAFF: readonly StaffDeptSpec[] = [
  {
    id: 'emp_rd',
    nameKey: 'tx.staff.rd',
    buildCost: 1500,
    buildEp: 22,
    upkeepPerDay: 50,
    passive: 'delivery',
    linkedSkill: 'sk_prompt',
  },
  {
    id: 'emp_cr',
    nameKey: 'tx.staff.cr',
    buildCost: 1200,
    buildEp: 20,
    upkeepPerDay: 40,
    passive: 'traffic',
    linkedSkill: 'sk_content',
  },
  {
    id: 'emp_ops',
    nameKey: 'tx.staff.ops',
    buildCost: 1000,
    buildEp: 18,
    upkeepPerDay: 35,
    passive: 'costCut',
    linkedSkill: 'sk_prompt',
  },
]

export const STAFF_BY_ID = new Map(STAFF.map((dept) => [dept.id, dept]))
