import { describe, expect, it } from 'vitest'
import { loadPack } from '../src/content/pack'
import { createInitialGame } from '../src/core/gameState'
import { CURRENT_SCHEMA_VERSION, MemoryStorage, SAVE_KEYS, checksum, readSave, readSettings, writeSave, writeSettings } from '../src/core/saveSystem'
import { resolveTurn } from '../src/core/simEngine'
import type { GameState } from '../src/core/types'

const pack = loadPack()

function game(seed = 1): GameState {
  const cls = pack.classes[0]!
  const base = createInitialGame({ seed, classId: cls.id, talentId: cls.talents[0]!, nickname: '存档', pack, now: 0 })
  return resolveTurn({ ...base, slots: [{ cardId: 'content' }, null, null] }, pack).state
}

describe('SaveSystem（docs/04 §8、NFR-REL-1）', () => {
  it('写入后可原样读回，包含随机状态', async () => {
    const port = new MemoryStorage()
    const state = game()
    await writeSave(state, port, 1)
    const loaded = await readSave(port, pack, 2)
    expect(loaded.kind).toBe('ok')
    if (loaded.kind === 'ok') {
      expect(loaded.state).toEqual(state)
      expect(loaded.state.rng).toEqual(state.rng)
      expect(loaded.state.history.length).toBe(state.history.length)
    }
  })

  it('没有存档时返回 none，而不是报错', async () => {
    const loaded = await readSave(new MemoryStorage(), pack, 1)
    expect(loaded.kind).toBe('none')
  })

  it('存档被手改后校验和不匹配 → broken，并保留损坏副本', async () => {
    const port = new MemoryStorage()
    const state = game()
    await writeSave(state, port, 1)
    const raw = (await port.get(SAVE_KEYS.save))!
    const box = JSON.parse(raw) as { state: GameState }
    box.state.res.cash = 500000
    const tampered = JSON.stringify(box)
    await port.set(SAVE_KEYS.save, tampered)
    const loaded = await readSave(port, pack, 99)
    expect(loaded.kind).toBe('broken')
    if (loaded.kind === 'broken') {
      expect(['checksum', 'json', 'shape']).toContain(loaded.detail)
      expect(await port.get(loaded.backupKey)).toBe(tampered)
    }
  })

  it('非 JSON 内容不崩溃', async () => {
    const port = new MemoryStorage()
    await port.set(SAVE_KEYS.save, '{ not json')
    expect((await readSave(port, pack, 1)).kind).toBe('broken')
  })

  it('未来版本的存档明确报 incompatible，不静默损坏', async () => {
    const port = new MemoryStorage()
    const state = game()
    const body = JSON.stringify(state)
    await port.set(
      SAVE_KEYS.save,
      JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION + 1, contentVersion: state.meta.contentVersion, checksum: checksum(body), savedAt: 1, state }),
    )
    expect((await readSave(port, pack, 1)).kind).toBe('incompatible')
  })

  it('v1 存档缺少 restDays → 迁移补 0 并升级版本号（docs/04 §8 迁移链）', async () => {
    const port = new MemoryStorage()
    const v1 = game()
    const timers = { ...v1.timers } as unknown as Record<string, number>
    delete timers.restDays
    const state = { ...v1, timers, meta: { ...v1.meta, schemaVersion: 1 } }
    const body = JSON.stringify(state)
    await port.set(
      SAVE_KEYS.save,
      JSON.stringify({ schemaVersion: 1, contentVersion: state.meta.contentVersion, checksum: checksum(body), savedAt: 1, state: JSON.parse(body) }),
    )
    const loaded = await readSave(port, pack, 2)
    expect(loaded.kind).toBe('ok')
    if (loaded.kind === 'ok') {
      expect(loaded.state.timers.restDays).toBe(0)
      expect(loaded.state.meta.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    }
  })

  it('存储配额耗尽时保留内存态并返回可提示的失败（FR-1001b）', async () => {
    const port = new MemoryStorage(2)
    await port.set('a', '1')
    await port.set('b', '2')
    const result = await writeSave(game(), port, 3)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('quota')
  })

  it('内容版本变化只更新标记，不判为损坏', async () => {
    const port = new MemoryStorage()
    const state = { ...game(), meta: { ...game().meta, contentVersion: 999 } }
    await writeSave(state, port, 1)
    const loaded = await readSave(port, pack, 2)
    expect(loaded.kind).toBe('ok')
    if (loaded.kind === 'ok') expect(loaded.state.meta.contentVersion).toBe(pack.version)
  })

  it('设置：默认值合并、持久化、坏数据回退默认', async () => {
    const port = new MemoryStorage()
    expect((await readSettings(port)).aiProvider).toBe('preset')
    await writeSettings({ motion: false, sound: true, aiProvider: 'ollama', ollamaUrl: 'http://127.0.0.1:11434', ollamaModel: 'qwen2.5:7b', remoteUrl: '', remoteModel: '', remoteKey: '' }, port)
    const loaded = await readSettings(port)
    expect(loaded.aiProvider).toBe('ollama')
    expect(loaded.motion).toBe(false)
    await port.set(SAVE_KEYS.settings, 'broken')
    expect((await readSettings(port)).aiProvider).toBe('preset')
  })
})
