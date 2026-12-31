import { BALANCE, ZERO_MODS } from './balance'
import { qualityScore } from './formulas'
import { seedRng } from './rng'
import { mergeMods, modsFromSource, skillEffectsOf } from './modifiers'
import type { ClassSpec, ContentPack, GameState, ModSet, Order, Resources, TalentSpec } from './types'

/** 开局（docs/02 §3）。初始资源全部来自内容表，逻辑里不写死。 */
export function createInitialGame(
  opts: { seed: number; classId: string; talentId: string; nickname: string; pack: ContentPack; now: number },
): GameState {
  const cls = classOf(opts.pack, opts.classId)
  const talent = opts.pack.talents.find((item) => item.id === opts.talentId)
  if (!talent || talent.classId !== cls.id) throw new Error(`天赋 ${opts.talentId} 不属于职业 ${cls.id}`)

  const res: Resources = { ...cls.start }
  if (talent.start) {
    for (const [key, value] of Object.entries(talent.start) as [keyof Resources, number][]) {
      res[key] = (res[key] ?? 0) + value
    }
  }

  return {
    meta: {
      schemaVersion: BALANCE.schemaVersion,
      contentVersion: opts.pack.version,
      seed: opts.seed,
      createdAt: opts.now,
      nickname: opts.nickname,
      classId: cls.id,
      talentId: talent.id,
    },
    day: 1,
    stage: 1,
    res,
    flags: [],
    streak: { negativeEnergy: 0, positiveEnergy: 0, quietDays: 0, lateNights: 0, bedCount: 0 },
    orders: [],
    tools: [],
    staff: [],
    skills: {},
    learningsThisStage: 0,
    trackSwitches: 0,
    stats: { totalIncome: 0, deliveriesPaid: 0, reworkTotal: 0, nightWork: 0 },
    effects: [],
    eventState: { usedOnce: [], lastUsedDay: {}, recent: [] },
    slots: [null, null, null],
    timers: { shakyDays: 0, extraDays: 0, bedDays: 0, privateBuffer: 0, restDays: 0, followUp: null },
    history: [],
    rng: seedRng(opts.seed),
    phase: 'planning',
  }
}

export function classOf(pack: ContentPack, classId: string): ClassSpec {
  const cls = pack.classes.find((item) => item.id === classId)
  if (!cls) throw new Error(`未知职业 ${classId}`)
  return cls
}

export function talentOf(pack: ContentPack, talentId: string): TalentSpec | undefined {
  return pack.talents.find((item) => item.id === talentId)
}

/** 当前生效修正表（docs/04 §4）。调试面板与所有公式的唯一倍率来源。 */
export function computeMods(state: GameState, pack: ContentPack): ModSet {
  const cls = classOf(pack, state.meta.classId)
  const talent = talentOf(pack, state.meta.talentId)
  const tools = pack.tools.filter((tool) => state.tools.includes(tool.id))
  const base = modsFromSource({ classSpec: cls, talent, tools })
  if (!state.flags.includes('shakyFoundation')) return base
  // 地基不稳：产出类倍率整体打折（docs/02 §4.1「硬闯」的代价）
  return mergeMods(base, {
    deliveryProgressMult: BALANCE.stage2.shakyMult,
    contentTrafficMult: BALANCE.stage2.shakyMult,
  })
}

export function skillsOf(state: GameState, pack: ContentPack) {
  return skillEffectsOf(state.skills, pack.skills)
}

export const emptyMods = (): ModSet => ({ ...ZERO_MODS })

export const activeOrders = (state: GameState): Order[] => state.orders.filter((o) => o.status === 'active')
export const offeredOrders = (state: GameState): Order[] => state.orders.filter((o) => o.status === 'offered')
export const findOrder = (state: GameState, id: string | undefined): Order | undefined =>
  id === undefined ? undefined : state.orders.find((order) => order.id === id)

export function staffDaysRun(state: GameState, day: number): number {
  return state.staff.reduce((sum, dept) => sum + Math.max(0, day - dept.startedDay), 0)
}

export const RES_KEYS: (keyof Resources)[] = ['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance']

export function snapshot(state: GameState): Resources {
  return { ...state.res }
}

/**
 * 玩家当前可交付质量的估计值（无噪声）。
 * 存在意义是「让客户期望可比」：没有这个数，接单就是盲选，违反 docs/01 AC-304a。
 */
export function estimateQuality(state: GameState, pack: ContentPack): number {
  const mods = computeMods(state, pack)
  return qualityScore({
    skillLevel: skillLevelOf(state, 'sk_code'),
    toolQualityAdd: mods.qualityAdd,
    staffQualityAdd: averageStaffQuality(state),
    knowledge: state.res.knowledge,
    energy: state.res.energy,
    fatigued: state.flags.includes('fatigued'),
    shaky: state.flags.includes('shakyFoundation'),
    noise: 0,
  })
}

function skillLevelOf(state: GameState, id: string): number {
  return state.skills[id]?.level ?? 0
}

function averageStaffQuality(state: GameState): number {
  if (state.staff.length === 0) return 0
  return state.staff.reduce((sum, dept) => sum + dept.quality, 0) / state.staff.length
}
