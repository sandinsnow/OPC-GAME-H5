import { eventSchema } from '../content/schema'
import { BALANCE } from '../core/balance'
import { clampEffects } from '../core/formulas'
import type { GameEvent } from '../core/types'
import type { GameSettings } from '../core/saveSystem'
import { systemFor } from './prompts'

/**
 * AI 接入层（docs/06）。MVP 只要求「接口冻结 + preset 实现」（docs/01 FR-1101）；
 * ollama / remote 的连通性与生成在这里已可用，但事件抽取仍在阶段二才接入预取队列。
 */

export interface GenerationRequest {
  kind: 'event' | 'clientBrief' | 'npcLine' | 'reviewNote'
  prompt: string
  system?: string
  temperature?: number
  maxTokens?: number
}

export interface ProbeResult {
  ok: boolean
  models: string[]
  detail?: string
}

export interface AiProvider {
  readonly kind: GameSettings['aiProvider']
  probe(): Promise<ProbeResult>
  generate(request: GenerationRequest, signal: AbortSignal): Promise<string>
}

export class PresetProvider implements AiProvider {
  readonly kind = 'preset' as const
  probe(): Promise<ProbeResult> {
    return Promise.resolve({ ok: true, models: [] })
  }
  generate(): Promise<string> {
    return Promise.reject(new Error('preset provider 不生成内容'))
  }
}

export class OllamaProvider implements AiProvider {
  readonly kind = 'ollama' as const
  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
  ) {}

  async probe(): Promise<ProbeResult> {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(5000) })
      if (!response.ok) return { ok: false, models: [], detail: `HTTP ${response.status}` }
      const data = (await response.json()) as { models?: { name: string }[] }
      return { ok: true, models: (data.models ?? []).map((item) => item.name) }
    } catch (error) {
      return { ok: false, models: [], detail: error instanceof Error ? error.message : 'failed' }
    }
  }

  /** Ollama 的 stream 是 NDJSON（一行一个 JSON），不是 SSE（docs/06 §2.1-C1） */
  async generate(request: GenerationRequest, signal: AbortSignal): Promise<string> {
    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        stream: false,
        format: 'json',
        keep_alive: '10m',
        system: request.system ?? systemFor(request.kind),
        messages: [{ role: 'user', content: request.prompt }],
        options: {
          temperature: request.temperature ?? 0.8,
          top_p: 0.9,
          num_predict: request.maxTokens ?? 800,
        },
      }),
    })
    if (!response.ok) throw new Error(`ollama HTTP ${response.status}`)
    const data = (await response.json()) as { message?: { content?: string } }
    return data.message?.content ?? ''
  }
}

export class RemoteProvider implements AiProvider {
  readonly kind = 'remote' as const
  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
    private readonly apiKey: string,
  ) {}

  async probe(): Promise<ProbeResult> {
    if (!this.baseUrl || !this.apiKey) return { ok: false, models: [], detail: 'no-config' }
    try {
      const response = await fetch(`${this.baseUrl}/v1/models`, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) return { ok: false, models: [], detail: `HTTP ${response.status}` }
      const data = (await response.json()) as { data?: { id: string }[] }
      return { ok: true, models: (data.data ?? []).map((item) => item.id).slice(0, 8) }
    } catch (error) {
      return { ok: false, models: [], detail: error instanceof Error ? error.message : 'failed' }
    }
  }

  async generate(request: GenerationRequest, signal: AbortSignal): Promise<string> {
    const response = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model: this.model,
        temperature: request.temperature ?? 0.8,
        max_tokens: request.maxTokens ?? 800,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: request.system ?? systemFor(request.kind) },
          { role: 'user', content: request.prompt },
        ],
      }),
    })
    if (!response.ok) throw new Error(`remote HTTP ${response.status}`)
    const data = (await response.json()) as { choices?: { message?: { content?: string } }[] }
    return data.choices?.[0]?.message?.content ?? ''
  }
}

export function providerFrom(settings: GameSettings): AiProvider {
  switch (settings.aiProvider) {
    case 'ollama':
      return new OllamaProvider(settings.ollamaUrl || '/ollama', settings.ollamaModel || 'qwen2.5:7b')
    case 'remote':
      return new RemoteProvider(settings.remoteUrl, settings.remoteModel, settings.remoteKey)
    default:
      return new PresetProvider()
  }
}

export async function probeAi(settings: GameSettings): Promise<ProbeResult> {
  return providerFrom(settings).probe()
}

/** 设置只存本机，且不进存档（docs/06 §6）。 */
export async function saveAiSettings(settings: GameSettings): Promise<void> {
  if (typeof localStorage === 'undefined') return
  localStorage.setItem('opc.settings.v1', JSON.stringify(settings))
}

// ── 生成结果的解析与清洗（docs/06 §4.4）──────────────────────────────
const HTMLISH = /<[^>]+>|https?:\/\/|javascript:/i

export function extractJson(raw: string): unknown | null {
  const trimmed = raw.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      return JSON.parse(trimmed.slice(start, end + 1))
    } catch {
      return null
    }
  }
}

/** 校验 + 数值 clamp + 内容清洗；任何一步不过即返回 null，由调用方降级到预设库 */
export function parseGeneratedEvent(raw: string): GameEvent | null {
  const json = extractJson(raw)
  if (json === null) return null
  const parsed = eventSchema.safeParse(json)
  if (!parsed.success) return null
  const event = parsed.data as GameEvent
  if (HTMLISH.test(event.description) || event.choices.some((choice) => HTMLISH.test(choice.text + choice.feedback))) {
    return null
  }
  return {
    ...event,
    choices: event.choices.map((choice) => ({ ...choice, effects: clampEffects(choice.effects) })),
  }
}

// ── 挂机动态决策（迭代 P1-5 接入 A）──────────────────────────────
// 只让 AI 在「既有选项里挑一个序号」，效果数值仍由内容表决定——AI 写不了平衡（ADR-006）。
export async function aiPickChoice(provider: AiProvider, event: GameEvent): Promise<number | null> {
  if (provider.kind === 'preset') return null
  const prompt = [
    `事件标题：${event.title}`, // copy-ok 模型提示词，不进玩家界面
    `事件描述：${event.description}`, // copy-ok 模型提示词
    '可选行动：', // copy-ok 模型提示词
    ...event.choices.map((choice, index) => `${index}. ${choice.text}（代价与收益：${JSON.stringify(choice.effects)}）`), // copy-ok 模型提示词
    `请以一个小公司老板的视角选择最合理的一项，只回复 JSON：{"choice": 序号}。`, // copy-ok 模型提示词
  ].join('\n')
  try {
    const raw = await provider.generate({ kind: 'event', prompt, temperature: 0.3, maxTokens: 32 }, AbortSignal.timeout(10000))
    const json = extractJson(raw) as { choice?: unknown } | null
    const choice = json?.choice
    if (typeof choice !== 'number' && typeof choice !== 'string') return null
    const index = typeof choice === 'string' ? Number.parseInt(choice, 10) : choice
    if (!Number.isInteger(index) || index < 0 || index >= event.choices.length) return null
    return index
  } catch {
    return null // 连通性/解析失败一律回落到 0 号选项
  }
}
