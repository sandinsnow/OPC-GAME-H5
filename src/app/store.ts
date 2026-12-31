import { signal } from '@preact/signals'
import { BALANCE } from '../core/balance'
import { createInitialGame } from '../core/gameState'
import { goalProgress, stageLength } from '../core/goalEngine'
import { applyStageDecision, availableDecision, canDelay, type StageDecision } from '../core/flow'
import {
  appendStats,
  clearSave,
  readProfiles,
  readSave,
  readSettings,
  readStats,
  writeProfiles,
  writeSave,
  writeSettings,
  DEFAULT_SETTINGS,
  type ProfileStore,
  type RunRecord,
  type UserProfile,
} from '../core/saveSystem'
import type { GameSettings, StoragePort } from '../core/saveSystem'
import { acceptOrder, declineOrder, mergeEventIntoDay, resolveEventChoice, resolveTurn } from '../core/simEngine'
import { autoEventChoice, autoPlan } from './auto'
import { aiPickChoice, providerFrom } from '../ai/service'
import { t } from '../content/texts'
import type { StageId } from '../core/types'
import type { TelemetryPort } from '../core/telemetry'
import type { ActionPlan, ContentPack, GameState, TurnResult } from '../core/types'

export type Screen =
  | 'boot'
  | 'menu'
  | 'guide'
  | 'roleCreate'
  | 'game'
  | 'stageSettle'
  | 'ending'
  | 'settings'
  | 'help'
  | 'stats'
  | 'profiles'
export type Drawer = 'tools' | 'staff' | 'skills' | 'log' | null

export interface Ports {
  storage: StoragePort
  telemetry: TelemetryPort
  now: () => number
}

/** 应用层唯一的状态写入入口（docs/04 §2）。UI 只 dispatch，不算数值。 */
export class GameStore {
  readonly screen = signal<Screen>('boot')
  readonly state = signal<GameState | null>(null)
  readonly settings = signal<GameSettings>({ ...DEFAULT_SETTINGS })
  readonly hasSave = signal(false)
  readonly lastResult = signal<TurnResult | null>(null)
  /** 当日因果明细是否展开（docs/01 E2） */
  readonly recap = signal(false)
  readonly drawer = signal<Drawer>(null)
  readonly toast = signal<{ key: string; tone: 'info' | 'warn' | 'danger'; params?: Record<string, string | number> } | null>(null)
  readonly pendingStage = signal<{ stage: StageId; mainDone: number; total: number } | null>(null)
  /** 挂机周报（迭代 P1-5）：自动经营结束后的周期结算摘要 */
  readonly autoReport = signal<{ days: { day: number; income: number; energyNet: number; eventTitle: string | null; orders: string[]; viaAi?: boolean }[]; ran: number } | null>(null)
  /** 用户档案（迭代 P1-9）：多用户隔离存档与统计 */
  readonly profiles = signal<ProfileStore | null>(null)
  readonly stats = signal<RunRecord[] | null>(null)
  private profileId = 'default'
  readonly aiBadge = signal<'off' | 'checking' | 'on' | 'fallback'>('off')
  private saveQueue: Promise<void> = Promise.resolve()

  constructor(
    private readonly pack: ContentPack,
    private readonly ports: Ports,
  ) {}

  async boot(): Promise<void> {
    this.settings.value = await readSettings(this.ports.storage)
    this.profiles.value = await readProfiles(this.ports.storage)
    this.profileId = this.profiles.value.activeId
    const loaded = await readSave(this.ports.storage, this.pack, this.ports.now(), this.profileId)
    if (loaded.kind === 'ok') {
      this.state.value = loaded.state
      this.hasSave.value = true
    } else if (loaded.kind === 'broken') {
      this.ports.telemetry.track({ n: 'save_error', p: { kind: 'broken' } })
      this.showToast('tx.err.save.broken', 'warn')
    } else if (loaded.kind === 'incompatible') {
      this.ports.telemetry.track({ n: 'save_error', p: { kind: 'incompatible' } })
    }
    const via = locationOf().via
    this.ports.telemetry.track({ n: 'session_start', p: { via, hasSave: this.hasSave.value } })
    this.screen.value = this.hasSave.value ? 'menu' : 'guide'
  }

  /** 新开一局；有存档时由调用方负责先确认覆盖 */
  newGame(classId: string, talentId: string, nickname: string): void {
    const seed = (this.ports.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0
    const state = createInitialGame({
      seed,
      classId,
      talentId,
      nickname: nickname.trim().slice(0, 12),
      pack: this.pack,
      now: this.ports.now(),
    })
    this.state.value = state
    this.pendingStage.value = null
    this.lastResult.value = null
    this.recap.value = false
    this.screen.value = 'game'
    this.ports.telemetry.track({
      n: 'role_created',
      p: { classId, talentId, dayLength: stageLength(state, this.pack) },
    })
    void this.persist()
  }

  place(slot: 0 | 1 | 2, plan: ActionPlan | null): void {
    const state = this.mustState()
    const slots: (ActionPlan | null)[] = [...state.slots]
    slots[slot] = plan
    this.state.value = { ...state, slots }
    void this.persist()
  }

  /**
   * 技能面板里的「学习这项」：不新开一条数值路径，
   * 只是把学习动作塞进第一个空时段，与点行动卡走同一条结算（docs/12 剩余清单 #1）。
   */
  learnNow(skillId: string): void {
    const state = this.mustState()
    const slot = state.slots.findIndex((plan) => plan === null)
    if (slot < 0) {
      this.showToast('tx.err.slotFull', 'warn')
      return
    }
    this.place(slot as 0 | 1 | 2, { cardId: 'learn', skillId })
  }

  clearDrawer(): void {
    this.drawer.value = null
  }

  openDrawer(name: Exclude<Drawer, null>): void {
    this.drawer.value = name
  }

  accept(orderId: string, prepay: boolean): void {
    this.state.value = acceptOrder(this.mustState(), orderId, prepay, this.pack)
    void this.persist()
  }

  decline(orderId: string): void {
    this.state.value = declineOrder(this.mustState(), orderId)
    void this.persist()
  }

  subscribe(toolId: string): void {
    const state = this.mustState()
    if (state.tools.includes(toolId)) return
    this.state.value = { ...state, tools: [...state.tools, toolId] }
    void this.persist()
  }

  unsubscribe(toolId: string): void {
    const state = this.mustState()
    this.state.value = { ...state, tools: state.tools.filter((id) => id !== toolId) }
    void this.persist()
  }

  /** 结算本日。返回后 UI 根据 state.phase / screen 决定呈现什么 */
  endDay(): void {
    const state = this.mustState()
    this.recap.value = false
    const { result, state: next } = resolveTurn(state, this.pack)
    this.lastResult.value = result
    this.state.value = next
    // 里程碑反馈（迭代 P1-4）：主目标由未完成翻转为完成时弹一次提示
    const before = goalProgress(state, this.pack)
    const after = goalProgress(next, this.pack)
    const fresh = after.items.filter((item) => item.kind === 'main' && item.done && !before.items.find((b) => b.id === item.id)?.done)
    if (fresh[0]) {
      this.showToast('tx.milestone.goal', 'info', { name: t(fresh[0].descKey, { target: fresh[0].target }) })
    }
    this.ports.telemetry.track({
      n: 'day_end',
      p: {
        day: result.day,
        stage: state.stage,
        res: { ...next.res },
        cards: result.applied.filter((item) => item.ok).map((item) => item.cardId),
      },
    })
    if (result.outcome.kind === 'bankrupt' || result.outcome.kind === 'healthCollapse') {
      this.finishWithoutEnding(next, result.outcome.kind)
      return
    }
    if (result.outcome.kind === 'gameEnd') {
      this.enterEnding(next, result.outcome.endingId)
      return
    }
    if (result.outcome.kind === 'stageEnd') {
      this.pendingStage.value = { stage: result.outcome.stage, mainDone: result.outcome.mainDone, total: result.goalProgress.mainTotal }
      this.screen.value = 'stageSettle'
      void this.persist()
      return
    }
    if (next.phase === 'planning') this.recap.value = true
    void this.persist()
  }

  /**
   * 挂机结算（迭代 P1-5）：自动排班、自动接单、自动处理事件，按周期结算并出周报。
   * 只走与手动完全相同的 endDay/chooseEvent 路径，保证数值口径一致；
   * 遇到关卡结算/终局立即停下，把界面交还给玩家。
   */
  async autoRun(days = 7): Promise<void> {
    const report: { day: number; income: number; energyNet: number; eventTitle: string | null; orders: string[]; viaAi?: boolean }[] = []
    let ran = 0
    for (let guard = 0; guard < days * 2 + 4 && ran < days; guard++) {
      const state = this.mustState()
      if (state.phase === 'awaitEvent') {
        const eventId = state.pendingEvent?.event.id
        const eventTitle = state.pendingEvent?.event.title ?? null
        // 迭代 P1-5 接入 A：配置了 ollama/remote 时由 AI 在既有选项里挑序号，
        // 效果数值仍由内容表决定（ADR-006）；任何失败回落 0 号选项。
        const provider = providerFrom(this.settings.value)
        const aiIndex = await aiPickChoice(provider, state.pendingEvent!.event)
        const viaAi = aiIndex !== null
        this.chooseEvent(aiIndex ?? autoEventChoice(state.pendingEvent!.event.choices.length))
        const merged = this.lastResult.value
        report.push({
          day: merged?.day ?? state.day,
          income: 0,
          energyNet: Math.round((merged?.resourceDelta.energy ?? 0) * 10) / 10,
          eventTitle,
          orders: (merged?.orders ?? []).filter((o) => o.kind !== 'offered').map((o) => o.kind),
          viaAi,
        })
        continue
      }
      if (state.phase !== 'planning') break
      // 自动排班 + 自动接单（最多同时 2 单），再走标准 endDay 结算
      const plans = autoPlan(state, this.pack)
      for (const [slot, plan] of plans.entries()) {
        if (plan && !state.slots[slot]) this.place(slot as 0 | 1 | 2, plan)
      }
      const activeCount = state.orders.filter((order) => order.status === 'active').length
      const offered = state.orders.filter((order) => order.status === 'offered')
      for (const order of offered) {
        if (state.orders.filter((o) => o.status === 'active').length >= 2) break
        this.accept(order.id, false)
      }
      const before = this.mustState()
      this.endDay()
      ran += 1
      const settled = this.lastResult.value
      report.push({
        day: settled?.day ?? before.day,
        income: settled?.settlement.income ?? 0,
        energyNet: Math.round(((settled?.settlement.energyRecovered ?? 0) - (settled?.settlement.energyUsed ?? 0)) * 10) / 10,
        eventTitle: null,
        orders: (settled?.orders ?? []).filter((o) => o.kind !== 'offered').map((o) => o.kind),
      })
      // 事件把本日转入 awaitEvent，下一轮循环先处理事件再继续
      if (this.mustState().phase === 'awaitEvent') continue
      if (this.pendingStage.value || this.screen.value !== 'game') break
    }
    this.recap.value = false
    this.autoReport.value = { days: report, ran }
    this.ports.telemetry.track({ n: 'auto_run', p: { days: ran } })
    void this.persist()
  }

  // ── 用户档案管理（迭代 P1-9）：多档案隔离存档与统计 ──

  async refreshProfiles(): Promise<void> {
    this.profiles.value = await readProfiles(this.ports.storage)
  }

  async createProfile(name: string): Promise<void> {
    const store = this.profiles.value ?? (await readProfiles(this.ports.storage))
    const id = `p${this.ports.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`
    const list = [...store.list, { id, name: name.trim().slice(0, 12) || t('tx.profile.defaultName', { n: store.list.length + 1 }), createdAt: this.ports.now() }]
    const next: ProfileStore = { list, activeId: store.activeId }
    this.profiles.value = next
    await writeProfiles(this.ports.storage, next)
    this.showToast('tx.profile.created', 'info')
  }

  async switchProfile(id: string): Promise<void> {
    const store = this.profiles.value ?? (await readProfiles(this.ports.storage))
    if (!store.list.some((profile) => profile.id === id)) return
    const next: ProfileStore = { ...store, activeId: id }
    this.profiles.value = next
    await writeProfiles(this.ports.storage, next)
    await this.loadProfile(id)
  }

  async deleteProfile(id: string): Promise<void> {
    const store = this.profiles.value ?? (await readProfiles(this.ports.storage))
    if (id === 'default' || !store.list.some((profile) => profile.id === id)) return
    const list = store.list.filter((profile) => profile.id !== id)
    let activeId = store.activeId
    if (activeId === id) {
      activeId = list[0]!.id
      await clearSave(this.ports.storage, id)
      await this.loadProfile(activeId)
    }
    const next: ProfileStore = { list, activeId }
    this.profiles.value = next
    await writeProfiles(this.ports.storage, next)
  }

  private async loadProfile(id: string): Promise<void> {
    this.profileId = id
    this.profiles.value = this.profiles.value ? { ...this.profiles.value, activeId: id } : this.profiles.value
    const loaded = await readSave(this.ports.storage, this.pack, this.ports.now(), id)
    if (loaded.kind === 'ok') {
      this.state.value = loaded.state
      this.hasSave.value = true
    } else {
      this.state.value = null
      this.hasSave.value = false
    }
    this.pendingStage.value = null
    this.lastResult.value = null
    this.recap.value = false
    this.autoReport.value = null
    this.screen.value = this.hasSave.value ? 'menu' : 'guide'
  }

  toProfiles(): void {
    void this.refreshProfiles()
    this.screen.value = 'profiles'
  }

  async openStats(): Promise<void> {
    this.stats.value = await readStats(this.ports.storage, this.profileId)
    this.screen.value = 'stats'
  }

  closeStats(): void {
    this.screen.value = 'menu'
    this.stats.value = null
  }

  closeProfiles(): void {
    this.screen.value = 'menu'
  }

  closeAutoReport(): void {
    this.autoReport.value = null
  }

  chooseEvent(choiceIndex: number): void {
    const state = this.mustState()
    const eventId = state.pendingEvent?.event.id
    const dayResult = this.lastResult.value
    const { result, state: next } = resolveEventChoice(state, choiceIndex, this.pack)
    if (eventId) {
      this.ports.telemetry.track({ n: 'event_resolved', p: { eventId, choice: choiceIndex, source: 'preset' } })
    }
    this.state.value = next
    // 事件是「本日的一部分」，结算面板要把行动明细和事件后果并成一份账
    this.lastResult.value = dayResult && dayResult.day === result.day ? mergeEventIntoDay(dayResult, result) : result
    this.recap.value = result.outcome.kind === 'continue'

    if (result.outcome.kind === 'bankrupt' || result.outcome.kind === 'healthCollapse') {
      this.finishWithoutEnding(next, result.outcome.kind)
      return
    }
    if (result.outcome.kind === 'gameEnd') {
      this.enterEnding(next, result.outcome.endingId)
      return
    }
    if (result.outcome.kind === 'stageEnd') {
      this.pendingStage.value = { stage: result.outcome.stage, mainDone: result.outcome.mainDone, total: result.goalProgress.mainTotal }
      this.screen.value = 'stageSettle'
    }
    void this.persist()
  }

  /** 关卡超时抉择（docs/02 §4.1）：延期 7 天 或 硬闯带「地基不稳」 */
  chooseStageTimeout(kind: 'delay' | 'force'): void {
    const outcome = applyStageDecision(this.mustState(), this.pack, kind)
    this.state.value = outcome.state
    this.pendingStage.value = null
    this.screen.value = outcome.screen
    void this.persist()
  }

  /** 关卡结算页的「进入下一关」 */
  continueStage(): void {
    const state = this.mustState()
    const pending = this.pendingStage.value
    if (!pending) {
      this.screen.value = 'game'
      return
    }
    this.ports.telemetry.track({
      n: 'stage_end',
      p: { stage: pending.stage, done: pending.mainDone, from: state.day, to: stageLength(state, this.pack) },
    })
    const decision: StageDecision = availableDecision(
      { stage: pending.stage, mainDone: pending.mainDone, mainTotal: pending.total },
      canDelay(state),
    )
    const outcome = applyStageDecision(state, this.pack, decision)
    this.state.value = outcome.state
    this.pendingStage.value = null
    this.screen.value = outcome.screen
    if (outcome.screen === 'ending') this.trackEnd(outcome.state)
    void this.persist()
  }

  private enterEnding(state: GameState, endingId: string): void {
    this.state.value = { ...state, phase: 'ended', endingId }
    this.screen.value = 'ending'
    this.trackEnd({ ...state, endingId })
    void this.persist()
  }

  private finishWithoutEnding(state: GameState, kind: 'bankrupt' | 'healthCollapse'): void {
    this.state.value = { ...state, phase: 'ended', endingId: kind === 'bankrupt' ? 'ed_bankrupt' : 'ed_health' }
    this.screen.value = 'ending'
    this.trackEnd(this.state.value)
    void this.persist()
  }

  private trackEnd(state: GameState): void {
    this.ports.telemetry.track({
      n: 'game_end',
      p: { endingId: state.endingId ?? 'unknown', days: state.day, income: Math.round(state.stats.totalIncome) },
    })
    // 历史统计（迭代 P1-8）：每局终局写一条记录，供统计页聚合
    const record: RunRecord = {
      endedAt: this.ports.now(),
      endingId: state.endingId ?? 'unknown',
      days: state.day,
      income: Math.round(state.stats.totalIncome),
      deliveries: state.stats.deliveriesPaid,
      events: state.history.filter((record) => record.event).length,
      classId: state.meta.classId,
      talentId: state.meta.talentId,
    }
    void appendStats(this.ports.storage, this.profileId, record)
  }

  toMenu(): void {
    this.screen.value = 'menu'
  }

  dismissRecap(): void {
    this.recap.value = false
  }

  toRoleCreate(): void {
    this.screen.value = 'roleCreate'
  }

  toSettings(): void {
    this.screen.value = 'settings'
  }

  toHelp(): void {
    this.screen.value = 'help'
  }

  resume(): void {
    this.screen.value = this.state.value?.phase === 'ended' ? 'ending' : 'game'
  }

  async saveSettings(patch: Partial<GameSettings>): Promise<void> {
    const next = { ...this.settings.value, ...patch }
    this.settings.value = next
    await writeSettings(next, this.ports.storage)
    this.showToast('tx.settings.ai.saved', 'info')
  }

  private persist(): Promise<void> {
    const state = this.state.value
    if (!state) return Promise.resolve()
    this.saveQueue = this.saveQueue.then(() => this.writeState(state))
    return this.saveQueue
  }

  private async writeState(state: GameState): Promise<void> {
    const result = await writeSave(state, this.ports.storage, this.ports.now(), this.profileId)
    if (!result.ok) {
      this.ports.telemetry.track({ n: 'save_error', p: { kind: 'quota' } })
      this.showToast('tx.err.save.quota', 'warn')
    }
  }

  private mustState(): GameState {
    const state = this.state.value
    if (!state) throw new Error('游戏尚未开始')
    return state
  }

  private showToast(key: string, tone: 'info' | 'warn' | 'danger', params?: Record<string, string | number>): void {
    this.toast.value = { key, tone, params }
  }
}

function locationOf(): { via: 'direct' | 'share' | 'search' } {
  if (typeof document === 'undefined') return { via: 'direct' }
  const ref = document.referrer
  if (ref.includes('weixin.qq.com') || ref.includes('twitter') || ref.includes('t.co')) return { via: 'share' }
  if (ref.includes('google.') || ref.includes('bing.')) return { via: 'search' }
  return { via: 'direct' }
}
