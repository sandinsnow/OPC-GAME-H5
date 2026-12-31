import type { ModDelta } from './types'

/**
 * 全局数值常量表（docs/05 §10）。
 * 规则：任何数值调整只改这里或内容表，然后必须重跑 `pnpm sim`（门禁 G-BAL）。
 * 逻辑代码里不允许出现玩法数值字面量。
 */
export const BALANCE = {
  schemaVersion: 3,
  contentVersion: 1,
  maxStage: 3,
  slotsPerDay: 3,

  energy: {
    max: 100,
    baseRecover: 32,
    /** 休息日恢复 40→46（2026-12-31 审查 P0-2）：稳键标准循环的净账此前为 0 或负，
     *  docs/02 §2.2 要求「2 产能 + 1 休息为正」。产能日维持 32 不变，保住激进打法的透支压力。 */
    restInstant: 18,
    restDayRecover: 44,
    lowThreshold: 20,
    lowOutputMult: 0.6,
    fatigueAfterNegativeDays: 4,
    fatigueMaxCap: 80,
    fatigueRecoverMult: 0.7,
    fatigueQualityPenalty: 10,
    fatigueExitStreak: 2,
    nightCostMult: 1.25,
    nightNextDayPenalty: 10,
    bedriddenDays: 2,
    /** 卧床期每日额外恢复（docs/02 §2.2「强制卧床跳过 2 日」的补偿） */
    bedriddenRecoverBonus: 15,
    bedCountForCollapse: 4,
  },

  money: {
    startCash: 5000,
    livingCostPerDay: 150,
    bankruptAt: -3000,
    /** 现金流安全网：AI 或事件给出的单选项现金变化被压进此区间（docs/06 §4.4） */
    clamp: { cash: [-3000, 5000], energy: [-40, 25], reputation: [-10, 10], traffic: [-30, 60], knowledge: [-5, 10], compliance: [-20, 10] },
  },

  market: {
    trafficDecay: 0.96,
    orderChanceDiv: 30,
    maxOrdersPerDay: 3,
    trafficPerOrder: 8,
    offeredOrdersMax: 3,
    prepayRate: 0.3,
    offerChance: 0.75,
    /** 报价挂在列表里的有效期（天）；接单后该字段改为交付截止日 */
    offerTtlDays: 2,
    overdueRepPenalty: 5,
    /** 客户打回重做的信誉损失 */
    reworkRepPenalty: 1,
    /** 质量太差但客户「勉强收货」：按此比例结款，信誉扣 repMin + 0..repNoise */
    grudgingPayRate: 0.6,
    grudgingRepMin: 3,
    grudgingRepNoise: 3,
    /** 成功交付的信誉收益区间与口碑带来的流量（docs/02 §3.2） */
    repGainMin: 2,
    repGainMax: 6,
    /**
     * 信誉 = 「难活也靠得住」。按订单模板档位（小/中/大）给基数，
     * 再按质量余量加一点：否则刷小单比交付大单涨得快，职业平衡怎么调都会歪。
     */
    repTierBonus: 2,
    repMarginDiv: 30,
    wordOfMouthTraffic: 1,
    repBase: 0.7,
    repCoef: 0.6,
  },

  quality: {
    /** 基准要落在「普通人的正常状态能过第 1 关小单」，否则疲劳惩罚会把所有单打成勉强收货 */
    base: 42,
    perSkillLevel: 5,
    energyDivisor: 10,
    noise: 8,
    toolMaxAdd: 15,
    staffMaxAdd: 12,
    reworkQGate: 10,
  },

  delivery: { progressPerAction: 20 },

  actions: {
    deliver: { ep: 20 },
    content: { ep: 14, traffic: 6, knowledge: 1 },
    learn: { ep: 16, exp: 45, knowledge: 0.5 },
    network: { ep: 10, reputation: 3, traffic: 3 },
    buildStaff: { ep: 22, knowledgeRequired: 15 },
    rest: { ep: 0 },
    explore: { ep: 12 },
    private: { ep: 8 },
    /** 合规处理：给玩家一个主动托住合规度的杠杆（没有它，合规只能一路下滑） */
    admin: { ep: 10, compliance: 6, knowledge: 0.5, cash: -150 },
    knowledgeDecayPerDay: 0.2,
    deliveryKnowledgeBonus: 2,
  },

  event: {
    baseChance: 0.3,
    extraPerImbalance: 0.05,
    maxImbalanceFactor: 3,
    guaranteedAfterQuietDays: 3,
    defaultCooldownDays: 10,
    maxPerDay: 1,
    recentChoiceMemory: 5,
  },

  /** 失衡 → 主题加权（docs/02 §5 第 4 步：把坏习惯变成内容） */
  tagBias: {
    lateNightsAtLeast: 3,
    energyBelow: 40,
    cashBelow: 2000,
    complianceBelow: 45,
    trafficAbove: 45,
    toolsAtLeast: 4,
    learnMin: 2,
    healthMult: 2,
    perfectionMult: 1.8,
    cashflowMult: 1.6,
    complianceMult: 1.8,
    hypeMult: 1.5,
    platformMult: 1.4,
    toolMult: 1.6,
    privateBufferMult: 0.5,
  },

  staff: {
    qualityKnowledgeDiv: 0.6,
    /** 30→36（2026-12-31 审查）：员工质量 50~53 距 60 出错线太近，出错扣信誉成为
     *  职业信誉差的主因（业务 ~52 次 vs 内容 ~45 次/局，差 14 点信誉）。
     *  抬到 56~59 后全员出错率大降、职业差收窄到 ~3 点；出错惩罚本身保留。 */
    qualityBase: 36,
    qualityPerSkill: 5,
    qualityNoise: [-5, 10],
    errorQualityThreshold: 60,
    errorReputationHit: 2,
    passiveDeliveryRange: [8, 18],
    passiveTrafficRange: [3, 9],
    passiveKnowledgeRange: [0.3, 1.0],
    upkeepCostCut: 0.05,
    runningDaysForGoal: 7,
  },

  skill: { expPerLevel: 100, maxLevel: 4, learnPerStage: 2 },

  goal: {
    s1: { cash: 2000, knowledge: 25, deliveriesPaid: 1, sideRep: 60 },
    s2: { income: 8000, deliveries: 3, staffDays: 7, traffic: 60, sideCompliance: 50 },
    /** 第 3 关（迭代 P1-3/B 扩张期）：拉长周期后的大目标，阈值随模拟定标 */
    s3: { income: 60000, reputation: 70, deliveriesPaid: 10, sideCompliance: 70 },
  },

  ending: {
    /**
     * 门槛按「稳健打法的实测分布」定标：好结局应当是少数人的成绩，而不是认真玩的默认奖励。
     * 改这里之前先跑 `DIAG=1 pnpm sim` 看中位数落在哪，再定阈值。
     * 2026-12-31 审查 P0-2 连带重定标：纪律性玩法（2 产能 + 1 休息）修复疲劳常态化后，
     * 返工/逾期/勉强收货归零、中位现金 11.6 万、信誉中位 78，旧阈值让超级个体率冲到 31%。
     * 按新分布重定：super 信誉 95（实测通过率 ~12%）、boutique 信誉 75。
     */
    super: { totalIncome: 80000, cash: 80000, reputation: 85, knowledge: 70, energy: 55, compliance: 82 },
    boutique: { cash: 60000, reputation: 75, compliance: 72, deliveriesPaid: 6 },
  },

  stage2: {
    delayDays: 7,
    delayCash: 800,
    delayEnergy: 15,
    shakyMult: 0.85,
    shakyDays: 10,
    /** 关间休整（docs/02 §4.3）：进入下一关后连续 restDays 日恢复 +restRecover，且不触发随机事件 */
    restDays: 3,
    restRecover: 10,
  },

  sim: { runs: 1000, qualitySlack: 4 },

  /** 无效动作识别阈值（docs/02 §6.4） */
  insight: {
    prepareRatio: 1.5,
    trackSwitchMin: 3,
    reworkMin: 3,
    nightWorkMin: 5,
    toolCountMin: 5,
    toolCashBelow: 2000,
  },

  /** 内容配额门禁（docs/01 §6、docs/05 §2.2）。minEvents 是上线门槛，minEventsBatch 是当前批次门槛 */
  content: { minEvents: 50, minEventsBatch: 24, minPerTag: 2 },
} as const

export const ZERO_MODS: ModDelta = {
  deliveryProgressMult: 1,
  contentTrafficMult: 1,
  priceMult: 1,
  qualityAdd: 0,
  learnEpAdd: 0,
  buildStaffEpAdd: 0,
  networkRepAdd: 0,
  staffQualityAdd: 0,
  upkeepMult: 1,
  trafficDecayOverride: 0,
  bankruptOverride: 0,
  livingCostAdd: 0,
  bigOrderRepReqAdd: 0,
  eventRiskMult: 1,
  recoverAdd: 0,
  compliancePerDay: 0,
  passiveIncomePerDay: 0,
  expectedQualityAdd: 0,
  contentEpAdd: 0,
  deliverEpAdd: 0,
  orderChanceMult: 1,
}

export const MOD_KEYS = Object.keys(ZERO_MODS) as (keyof ModDelta)[]
