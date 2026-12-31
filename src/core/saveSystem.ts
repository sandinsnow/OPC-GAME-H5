import { BALANCE } from './balance'
import type { ContentPack, GameState } from './types'

/**
 * 存档（docs/04 §8）。
 * MVP 采用「快照为主 + 校验和 + 迁移链」；重放式存档（FR-1002 文本码）留在 P1，
 * 因为接受/拒绝订单等即时动作目前不进入 history，重放需要先把它们写进日志。
 */
export const SAVE_KEYS = {
  save: 'opc.save.v1',
  settings: 'opc.settings.v1',
  meta: 'opc.meta.v1',
  profiles: 'opc.profiles.v1',
} as const

/** 每个档案一份存档：默认档案沿用旧键，兼容老玩家（迭代 P1-9） */
export const saveKeyFor = (profileId: string): string =>
  profileId === 'default' ? SAVE_KEYS.save : `${SAVE_KEYS.save}.${profileId}`
export const statsKeyFor = (profileId: string): string => `${SAVE_KEYS.save}.stats.${profileId}`

export interface UserProfile {
  id: string
  name: string
  createdAt: number
}

export interface ProfileStore {
  list: UserProfile[]
  activeId: string
}

/** 档案不存在时返回单默认档案；读失败按损坏档案处理（视为空） */
export async function readProfiles(port: StoragePort): Promise<ProfileStore> {
  const raw = await port.get(SAVE_KEYS.profiles)
  if (raw === null) return { list: [{ id: 'default', name: 'default', createdAt: 0 }], activeId: 'default' }
  try {
    const parsed = JSON.parse(raw) as Partial<ProfileStore>
    if (!Array.isArray(parsed.list) || parsed.list.length === 0 || typeof parsed.activeId !== 'string') {
      return { list: [{ id: 'default', name: 'default', createdAt: 0 }], activeId: 'default' }
    }
    return parsed as ProfileStore
  } catch {
    return { list: [{ id: 'default', name: 'default', createdAt: 0 }], activeId: 'default' }
  }
}

export async function writeProfiles(port: StoragePort, store: ProfileStore): Promise<void> {
  await port.set(SAVE_KEYS.profiles, JSON.stringify(store))
}

export interface RunRecord {
  endedAt: number
  /** 结局 id 或终局（bankrupt / healthCollapse） */
  endingId: string
  days: number
  income: number
  deliveries: number
  events: number
  classId: string
  talentId: string
}

export async function readStats(port: StoragePort, profileId: string): Promise<RunRecord[]> {
  const raw = await port.get(statsKeyFor(profileId))
  if (raw === null) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as RunRecord[]) : []
  } catch {
    return []
  }
}

export async function appendStats(port: StoragePort, profileId: string, record: RunRecord): Promise<void> {
  const list = await readStats(port, profileId)
  list.push(record)
  await port.set(statsKeyFor(profileId), JSON.stringify(list))
}

export interface StoragePort {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

export class MemoryStorage implements StoragePort {
  private map = new Map<string, string>()
  constructor(private failAfter = Infinity) {}
  async get(key: string): Promise<string | null> {
    return this.map.get(key) ?? null
  }
  async set(key: string, value: string): Promise<void> {
    if (this.map.size >= this.failAfter) throw new Error('QuotaExceededError')
    this.map.set(key, value)
  }
  async remove(key: string): Promise<void> {
    this.map.delete(key)
  }
}

export interface SaveEnvelope {
  schemaVersion: number
  contentVersion: number
  checksum: number
  savedAt: number
  state: GameState
}

/** crc32 的精简替代：FNV-1a 32 位，足够检出截断与手改 */
export function checksum(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

const MIGRATIONS: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>> = {
  /**
   * v1 → v2：timers 新增 restDays（关间休整，docs/02 §4.3）。
   * 老存档没有这个键，缺省按 0（不补发休整，避免读档白拿 3 天）。
   */
  1: (raw) => {
    const timers = (raw.timers ?? {}) as Record<string, unknown>
    return {
      ...raw,
      timers: { ...timers, restDays: 0 },
      meta: { ...((raw.meta ?? {}) as Record<string, unknown>), schemaVersion: BALANCE.schemaVersion },
    }
  },
  /**
   * v2 → v3：timers 新增 followUp（连锁后续事件，迭代 P1-2）。
   * 老存档没有连锁在途，缺省 null。
   */
  2: (raw) => {
    const timers = (raw.timers ?? {}) as Record<string, unknown>
    return {
      ...raw,
      timers: { ...timers, followUp: null },
      meta: { ...((raw.meta ?? {}) as Record<string, unknown>), schemaVersion: BALANCE.schemaVersion },
    }
  },
}

export async function writeSave(state: GameState, port: StoragePort, now: number, profileId = 'default'): Promise<WriteResult> {
  const body = JSON.stringify(state)
  const envelope: SaveEnvelope = {
    schemaVersion: state.meta.schemaVersion,
    contentVersion: state.meta.contentVersion,
    checksum: checksum(body),
    savedAt: now,
    state,
  }
  try {
    await port.set(saveKeyFor(profileId), JSON.stringify(envelope))
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: 'quota', detail: error instanceof Error ? error.message : 'unknown' }
  }
}

export type WriteResult = { ok: true } | { ok: false; reason: 'quota'; detail: string }

export type LoadResult =
  | { kind: 'none' }
  | { kind: 'ok'; state: GameState }
  | { kind: 'broken'; detail: string; backupKey: string }
  | { kind: 'incompatible'; detail: string }

export async function readSave(port: StoragePort, pack: ContentPack, now: number, profileId = 'default'): Promise<LoadResult> {
  const raw = await port.get(saveKeyFor(profileId))
  if (raw === null) return { kind: 'none' }

  let envelope: unknown
  try {
    envelope = JSON.parse(raw)
  } catch {
    return { kind: 'broken', detail: 'json', backupKey: await backup(port, raw, now, profileId) }
  }
  const box = envelope as Partial<SaveEnvelope>
  if (typeof box.state !== 'object' || box.state === null) {
    return { kind: 'broken', detail: 'shape', backupKey: await backup(port, raw, now, profileId) }
  }
  if (checksum(JSON.stringify(box.state)) !== box.checksum) {
    return { kind: 'broken', detail: 'checksum', backupKey: await backup(port, raw, now, profileId) }
  }

  let payload = box.state as unknown as Record<string, unknown>
  let version = box.schemaVersion ?? 0
  if (version > CURRENT_SCHEMA_VERSION) {
    return { kind: 'incompatible', detail: `存档版本 ${version} 高于当前程序` } // copy-ok 开发者诊断信息，不呈现给玩家
  }
  while (version < CURRENT_SCHEMA_VERSION) {
    const step = MIGRATIONS[version]
    if (!step) return { kind: 'incompatible', detail: `缺少 ${version} → ${version + 1} 迁移` } // copy-ok 同上
    payload = step(payload)
    version += 1
  }
  if (box.contentVersion !== undefined && box.contentVersion !== pack.version) {
    // 内容版本不同仍可继续：id 不复用规则保证旧引用有效，新增内容自然生效
    payload = { ...payload, meta: { ...(payload.meta as object), contentVersion: pack.version } }
  }
  return { kind: 'ok', state: payload as unknown as GameState }
}

export async function clearSave(port: StoragePort, profileId = 'default'): Promise<void> {
  await port.remove(saveKeyFor(profileId))
}

async function backup(port: StoragePort, raw: string, now: number, profileId = 'default'): Promise<string> {
  const key = `${saveKeyFor(profileId)}.broken-${now}`
  try {
    await port.set(key, raw)
  } catch {
    /* 备份失败不影响降级：主流程仍会开新局 */
  }
  return key
}

/** 单点声明（取自 BALANCE.schemaVersion）：改结构时同步递增并在 MIGRATIONS 补迁移函数 */
export const CURRENT_SCHEMA_VERSION = BALANCE.schemaVersion

export interface GameSettings {
  motion: boolean
  sound: boolean
  aiProvider: 'preset' | 'ollama' | 'remote'
  ollamaUrl: string
  ollamaModel: string
  remoteUrl: string
  remoteModel: string
  remoteKey: string
}

export const DEFAULT_SETTINGS: GameSettings = {
  motion: true,
  sound: true,
  aiProvider: 'preset',
  ollamaUrl: '/ollama',
  ollamaModel: 'qwen2.5:7b',
  remoteUrl: '',
  remoteModel: '',
  remoteKey: '',
}

export async function readSettings(port: StoragePort): Promise<GameSettings> {
  const raw = await port.get(SAVE_KEYS.settings)
  if (raw === null) return { ...DEFAULT_SETTINGS }
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<GameSettings>) }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** Key 只存本机，且不参与存档导出（docs/06 §6） */
export async function writeSettings(settings: GameSettings, port: StoragePort): Promise<void> {
  await port.set(SAVE_KEYS.settings, JSON.stringify(settings))
}
