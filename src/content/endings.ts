import { BALANCE } from '../core/balance'
import type { EndingRule } from '../core/types'

/**
 * 结局判定表（docs/02 §7.3、docs/05 §7）。
 * 按 order 升序求值，首个命中即结束；最后一条 requires 为空 = 兜底，保证互斥且完备（docs/01 AC-901a）。
 */
export const ENDINGS: readonly EndingRule[] = [
  {
    id: 'ed_super',
    nameKey: 'tx.ending.super.name',
    loglineKey: 'tx.ending.super.line',
    order: 10,
    requires: [
      { metric: 'totalIncome', op: '>=', target: BALANCE.ending.super.totalIncome },
      { metric: 'cash', op: '>=', target: BALANCE.ending.super.cash },
      { metric: 'reputation', op: '>=', target: BALANCE.ending.super.reputation },
      { metric: 'compliance', op: '>=', target: BALANCE.ending.super.compliance },
      { metric: 'knowledge', op: '>=', target: BALANCE.ending.super.knowledge },
      { metric: 'energy', op: '>=', target: BALANCE.ending.super.energy },
      { metric: 'fatigueFree', op: '>=', target: 1 },
    ],
  },
  {
    id: 'ed_boutique',
    nameKey: 'tx.ending.boutique.name',
    loglineKey: 'tx.ending.boutique.line',
    order: 20,
    requires: [
      { metric: 'cash', op: '>=', target: BALANCE.ending.boutique.cash },
      { metric: 'reputation', op: '>=', target: BALANCE.ending.boutique.reputation },
      { metric: 'compliance', op: '>=', target: BALANCE.ending.boutique.compliance },
      { metric: 'deliveriesPaid', op: '>=', target: BALANCE.ending.boutique.deliveriesPaid },
    ],
  },
  { id: 'ed_job', nameKey: 'tx.ending.job.name', loglineKey: 'tx.ending.job.line', order: 90, requires: [] },
]

/** 提前终止画面（不计入结局，但同样出回顾页） */
export const TERMINAL_KEYS = {
  bankrupt: { nameKey: 'tx.terminal.bankrupt.name', lineKey: 'tx.terminal.bankrupt.line' },
  healthCollapse: { nameKey: 'tx.terminal.health.name', lineKey: 'tx.terminal.health.line' },
} as const
