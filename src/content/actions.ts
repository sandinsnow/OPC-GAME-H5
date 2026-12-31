import { BALANCE } from '../core/balance'
import type { ActionCard } from '../core/types'

/** 行动卡池（docs/02 §2.3）。成本取自 BALANCE.actions，玩法数值不散落在内容里。 */
export const ACTIONS: readonly ActionCard[] = [
  { id: 'deliver', nameKey: 'tx.action.deliver', kind: 'produce', epCost: BALANCE.actions.deliver.ep, unlockedFromDay: 1 },
  { id: 'content', nameKey: 'tx.action.content', kind: 'build', epCost: BALANCE.actions.content.ep, unlockedFromDay: 1 },
  { id: 'learn', nameKey: 'tx.action.learn', kind: 'build', epCost: BALANCE.actions.learn.ep, unlockedFromDay: 1 },
  { id: 'network', nameKey: 'tx.action.network', kind: 'build', epCost: BALANCE.actions.network.ep, unlockedFromDay: 1 },
  {
    id: 'buildStaff',
    nameKey: 'tx.action.buildStaff',
    kind: 'build',
    epCost: BALANCE.actions.buildStaff.ep,
    unlockedFromDay: 1,
    requiresKnowledge: BALANCE.actions.buildStaff.knowledgeRequired,
  },
  { id: 'rest', nameKey: 'tx.action.rest', kind: 'recover', epCost: BALANCE.actions.rest.ep, unlockedFromDay: 1 },
  { id: 'explore', nameKey: 'tx.action.explore', kind: 'produce', epCost: BALANCE.actions.explore.ep, unlockedFromDay: 5 },
  { id: 'private', nameKey: 'tx.action.private', kind: 'recover', epCost: BALANCE.actions.private.ep, unlockedFromDay: 1 },
  { id: 'admin', nameKey: 'tx.action.admin', kind: 'build', epCost: BALANCE.actions.admin.ep, unlockedFromDay: 1 },
]

export const ACTION_BY_ID = new Map(ACTIONS.map((card) => [card.id, card]))
