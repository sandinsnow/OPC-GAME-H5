import { BALANCE } from '../core/balance'
import type { StageSpec } from '../core/types'

/** 关卡与目标（docs/02 §4、docs/05 §8）。迭代 P1-3/B：三关 40/70/40 = 150 天 */
export const STAGES: readonly StageSpec[] = [
  {
    id: 1,
    nameKey: 'tx.stage.1',
    /** 30→40（迭代 P1-3）：延长认知构建期，事件与经营节奏更从容 */
    days: 40,
    goals: [
      { id: 'M1.1', kind: 'main', metric: 'cash', op: '>=', target: BALANCE.goal.s1.cash, descKey: 'tx.goal.M1_1' },
      { id: 'M1.2', kind: 'main', metric: 'knowledge', op: '>=', target: BALANCE.goal.s1.knowledge, descKey: 'tx.goal.M1_2' },
      { id: 'M1.3', kind: 'main', metric: 'deliveriesPaid', op: '>=', target: BALANCE.goal.s1.deliveriesPaid, descKey: 'tx.goal.M1_3' },
      { id: 'S1.1', kind: 'side', metric: 'reputation', op: '>=', target: BALANCE.goal.s1.sideRep, descKey: 'tx.goal.S1_1' },
    ],
  },
  {
    id: 2,
    nameKey: 'tx.stage.2',
    /** 45→70（迭代 P1-3）：扩张期拉长，AI 员工与口碑的复利有时间长出来 */
    days: 70,
    goals: [
      { id: 'M2.1', kind: 'main', metric: 'totalIncome', op: '>=', target: BALANCE.goal.s2.income, descKey: 'tx.goal.M2_1' },
      { id: 'M2.2', kind: 'main', metric: 'deliveriesPaid', op: '>=', target: BALANCE.goal.s2.deliveries, descKey: 'tx.goal.M2_2' },
      { id: 'M2.3', kind: 'main', metric: 'staffDays', op: '>=', target: BALANCE.goal.s2.staffDays, descKey: 'tx.goal.M2_3' },
      { id: 'M2.4', kind: 'main', metric: 'traffic', op: '>=', target: BALANCE.goal.s2.traffic, descKey: 'tx.goal.M2_4' },
      { id: 'S2.1', kind: 'side', metric: 'compliance', op: '>=', target: BALANCE.goal.s2.sideCompliance, descKey: 'tx.goal.S2_1' },
    ],
  },
  {
    id: 3,
    nameKey: 'tx.stage.3',
    /** 40 天（迭代 P1-3/B）：扩张期，总收入与口碑的大目标 */
    days: 40,
    goals: [
      { id: 'M3.1', kind: 'main', metric: 'totalIncome', op: '>=', target: BALANCE.goal.s3.income, descKey: 'tx.goal.M3_1' },
      { id: 'M3.2', kind: 'main', metric: 'reputation', op: '>=', target: BALANCE.goal.s3.reputation, descKey: 'tx.goal.M3_2' },
      { id: 'M3.3', kind: 'main', metric: 'deliveriesPaid', op: '>=', target: BALANCE.goal.s3.deliveriesPaid, descKey: 'tx.goal.M3_3' },
      { id: 'S3.1', kind: 'side', metric: 'compliance', op: '>=', target: BALANCE.goal.s3.sideCompliance, descKey: 'tx.goal.S3_1' },
    ],
  },
]

export const STAGE_BY_ID = new Map(STAGES.map((stage) => [stage.id, stage]))

/** 第 1 关超期时「延期 / 硬闯」二选一事件（docs/02 §4.1） */
export const STAGE_TIMEOUT_CHOICE = {
  id: 'evt_stage_deadline_001',
  titleKey: 'tx.stage.timeout.title',
  descriptionKey: 'tx.stage.timeout.body',
  delayKey: 'tx.stage.timeout.delay',
  forceKey: 'tx.stage.timeout.force',
} as const
