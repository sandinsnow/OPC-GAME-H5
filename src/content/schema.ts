import { z } from 'zod'
import { BALANCE } from '../core/balance'
import { EVENT_TAGS, TAG } from '../core/types'
import type { EventEffects, GameEvent, EventTag } from '../core/types'

/** 内容校验（docs/05 §1）。构建期与 CI 都要过，失败即阻断。 */

const effectsSchema = z
  .object({
    cash: z.number().optional(),
    energy: z.number().optional(),
    reputation: z.number().optional(),
    traffic: z.number().optional(),
    knowledge: z.number().optional(),
    compliance: z.number().optional(),
  })
  .strict()

const choiceSchema = z
  .object({
    text: z.string().min(2).max(18),
    effects: effectsSchema,
    feedback: z.string().min(2).max(60),
    risk: z
      .object({
        chance: z.number().min(0).max(1),
        altEffects: effectsSchema,
        altFeedback: z.string().min(2).max(60),
      })
      .strict()
      .optional(),
    annotation: z.string().max(80).optional(),
    chain: z
      .object({ eventId: z.string().regex(/^evt_[a-z0-9_]+$/i), delayDays: z.number().int().min(1).max(10) })
      .strict()
      .optional(),
  })
  .strict()

export const eventSchema = z
  .object({
    id: z.string().regex(/^evt_[a-z0-9_]+$/i),
    title: z.string().min(2).max(20),
    tag: z.enum([...EVENT_TAGS] as [string, ...string[]]) as unknown as z.ZodType<EventTag>,
    stageRange: z.tuple([z.union([z.literal(1), z.literal(2), z.literal(3)]), z.union([z.literal(1), z.literal(2), z.literal(3)])]),
    condition: z.record(z.string(), z.tuple([z.enum(['<', '<=', '>', '>=']), z.number()])).optional(),
    weight: z.number().min(0),
    cooldownDays: z.number().int().min(0).max(60).optional(),
    onceOnly: z.boolean().optional(),
    scripted: z
      .object({ dayMin: z.number().int(), dayMax: z.number().int(), stage: z.union([z.literal(1), z.literal(2), z.literal(3)]) })
      .strict()
      .optional(),
    description: z.string().min(10).max(130),
    choices: z.array(choiceSchema).min(2).max(3),
    annotation: z.string().max(90).optional(),
  })
  .strict()

const EFFECT_KEYS = ['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance'] as const

const hasPositive = (effects: EventEffects): boolean =>
  EFFECT_KEYS.some((key) => (effects[key] ?? 0) > 0)
const hasNegative = (effects: EventEffects): boolean =>
  EFFECT_KEYS.some((key) => (effects[key] ?? 0) < 0)

/** 结构 schema 之外的语义与文案规则（docs/05 §1 第 2、3、6 条） */
export function checkEventSemantics(event: GameEvent, chainTargets: ReadonlySet<string> = new Set()): string[] {
  const errors: string[] = []
  if (event.annotation && /\bOPC\b/.test(event.annotation)) {
    errors.push(`${event.id} 现实注解使用未解释缩写 OPC，请写「一人公司」`)
  }
  event.choices.forEach((choice, index) => {
    if (!hasPositive(choice.effects) || !hasNegative(choice.effects)) {
      errors.push(`${event.id} 选项 ${index + 1}「${choice.text}」缺少代价或收益（E1：不存在正确答案）`)
    }
    if (Object.keys(choice.effects).length === 0) {
      errors.push(`${event.id} 选项 ${index + 1} 是「全 0 安全选项」`)
    }
  })
  // 连锁目标事件只经由 followUp 强制触发（迭代 P1-2），weight = 0 是合法的「不进随机池」
  if (!event.scripted && !chainTargets.has(event.id) && event.weight <= 0) {
    errors.push(`${event.id} 非脚本/连锁事件但 weight = 0，永远抽不到`)
  }
  return errors
}

export function validateEvents(events: readonly GameEvent[]): void {
  const problems: string[] = []
  const seen = new Set<string>()
  const chainTargets = new Set(events.flatMap((event) => event.choices.flatMap((choice) => (choice.chain ? [choice.chain.eventId] : []))))
  for (const event of events) {
    const parsed = eventSchema.safeParse(event)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        problems.push(`${event.id} · ${issue.path.join('.')} · ${issue.message}`)
      }
      continue
    }
    if (seen.has(event.id)) problems.push(`事件 id 重复：${event.id}（id 不复用规则）`)
    seen.add(event.id)
    problems.push(...checkEventSemantics(event, chainTargets))
    for (const [key] of Object.entries(event.condition ?? {})) {
      const known = [...EFFECT_KEYS, 'lateNights', 'deliveriesPaid', 'reworkTotal', 'totalIncome']
      if (!known.includes(key)) problems.push(`${event.id} 条件键未知：${key}`)
    }
    // 连锁校验（迭代 P1-2）：目标必须存在且不能自链；delayDays 由 zod 限 1~10
    for (const [index, choice] of event.choices.entries()) {
      if (choice.chain && choice.chain.eventId === event.id) {
        problems.push(`${event.id} 选项 ${index + 1} 连锁指向自己（会无限循环）`)
      }
    }
  }

  // 连锁目标存在性：需要全量 id 表，放在去重循环之后统一查
  const ids = new Set(events.map((event) => event.id))
  for (const event of events) {
    for (const [index, choice] of event.choices.entries()) {
      if (choice.chain && !ids.has(choice.chain.eventId)) {
        problems.push(`${event.id} 选项 ${index + 1} 连锁目标不存在：${choice.chain.eventId}`)
      }
    }
  }

  // 关卡覆盖与主题配额（docs/05 §2.2）
  const tags = new Map<string, number>()
  for (const event of events) tags.set(event.tag, (tags.get(event.tag) ?? 0) + 1)
  if (events.length < BALANCE.content.minEventsBatch) {
    problems.push(`事件总数 ${events.length} 低于本批次门槛 ${BALANCE.content.minEventsBatch}`)
  } else if (events.length < BALANCE.content.minEvents) {
    console.warn(`内容进度：事件 ${events.length}/${BALANCE.content.minEvents}，尚缺 ${BALANCE.content.minEvents - events.length} 条（docs/07 §5 后续批次）`)
  }
  for (const tag of EVENT_TAGS) {
    const n = tags.get(tag) ?? 0
    if (n < BALANCE.content.minPerTag) problems.push(`主题「${tag}」只有 ${n} 个事件，配额不足`)
  }

  // 结局兜底（docs/05 §1 第 6 条由 pack 校验器负责）
  if (problems.length > 0) {
    throw new Error(`内容校验未通过（${problems.length} 项）：\n` + problems.map((p) => `  · ${p}`).join('\n'))
  }
}
