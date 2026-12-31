import { describe, expect, it } from 'vitest'
import { aiPickChoice, PresetProvider, type AiProvider } from '../src/ai/service'
import { loadPack } from '../src/content/pack'
import type { GameSettings } from '../src/core/saveSystem'

const pack = loadPack()
const event = pack.events.find((item) => item.choices.length >= 2)!

function fakeProvider(reply: string): AiProvider {
  return {
    kind: 'ollama' as const,
    probe: () => Promise.resolve({ ok: true, models: ['fake'] }),
    generate: () => Promise.resolve(reply),
  }
}

const settings = (): GameSettings => ({
  motion: true,
  sound: false,
  aiProvider: 'ollama',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'fake',
  remoteUrl: '',
  remoteModel: '',
  remoteKey: '',
})

describe('aiPickChoice（迭代 P1-5 接入 A：挂机动态事件决策）', () => {
  it('合法 JSON 序号被采纳并夹在选项范围内', async () => {
    expect(await aiPickChoice(fakeProvider('{"choice":1}'), event)).toBe(1)
    expect(await aiPickChoice(fakeProvider('前言 {"choice":0} 后记'), event)).toBe(0)
  })
  it('越界 / 非法 / 垃圾输出一律返回 null（回落 0 号选项）', async () => {
    expect(await aiPickChoice(fakeProvider('{"choice":99}'), event)).toBeNull()
    expect(await aiPickChoice(fakeProvider('{"choice":-1}'), event)).toBeNull()
    expect(await aiPickChoice(fakeProvider('我觉得选第二个比较好'), event)).toBeNull()
  })
  it('preset provider 不生成，直接返回 null', async () => {
    expect(await aiPickChoice(new PresetProvider(), event)).toBeNull()
  })
  it('provider 异常（超时/网络）也回落 null', async () => {
    const bad: AiProvider = {
      kind: 'remote' as const,
      probe: () => Promise.resolve({ ok: false, models: [] }),
      generate: () => Promise.reject(new Error('network down')),
    }
    expect(await aiPickChoice(bad, event)).toBeNull()
  })
  it('settings 构造 ollama provider（不实际请求）', () => {
    expect(settings().aiProvider).toBe('ollama')
  })
})
