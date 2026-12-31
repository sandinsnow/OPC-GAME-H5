import { describe, expect, it } from 'vitest'
import { loadPack, validatePack } from '../src/content/pack'
import { checkEventSemantics, eventSchema, validateEvents } from '../src/content/schema'
import { TEXTS, hasMissingCopy, t } from '../src/content/texts'
import { BALANCE } from '../src/core/balance'
import type { GameEvent } from '../src/core/types'

const base: GameEvent = {
  id: 'evt_test_001',
  title: '测试事件',
  tag: '客户与现金流',
  stageRange: [1, 2],
  weight: 10,
  description: '这是一段用于结构校验的事件描述，长度控制在范围内。',
  choices: [
    { text: '要花代价的选项', effects: { cash: 500, energy: -8 }, feedback: '你拿到了钱，也搭进去了精力。' },
    { text: '另一个取舍', effects: { cash: -200, reputation: 3 }, feedback: '你花了钱换来一点名声。' },
  ],
}

describe('内容校验（docs/05 §1 七条规则）', () => {
  it('真实内容包通过全部校验', () => {
    expect(() => validatePack(loadPack())).not.toThrow()
  })

  it('「无代价的正确答案」被拒绝（体验红线 E1）', () => {
    const noCost: GameEvent = { ...base, choices: [{ text: '白拿钱', effects: { cash: 500 }, feedback: '很好' }, base.choices[1]!] }
    expect(checkEventSemantics(noCost).length).toBeGreaterThan(0)
  })

  it('全 0 选项被拒绝', () => {
    const zero: GameEvent = { ...base, choices: [{ text: '什么都不做', effects: {}, feedback: '无事发生' }, base.choices[1]!] }
    expect(checkEventSemantics(zero).length).toBeGreaterThan(0)
  })

  it('选项数量必须 2~3', () => {
    const one: GameEvent = { ...base, choices: [base.choices[0]!] }
    expect(eventSchema.safeParse(one).success).toBe(false)
    const four: GameEvent = { ...base, choices: [base.choices[0]!, base.choices[1]!, base.choices[0]!, base.choices[1]!] }
    expect(eventSchema.safeParse(four).success).toBe(false)
  })

  it('文本长度有上限（长度即排版风险）', () => {
    const tooLong: GameEvent = { ...base, description: '长'.repeat(200) }
    expect(eventSchema.safeParse(tooLong).success).toBe(false)
    const longChoice: GameEvent = { ...base, choices: [{ ...base.choices[0]!, text: '超'.repeat(30) }, base.choices[1]!] }
    expect(eventSchema.safeParse(longChoice).success).toBe(false)
  })

  it('未知标签与非法 id 被拒绝', () => {
    const badTag = { ...base, tag: '恋爱脑' as unknown as GameEvent['tag'] }
    expect(eventSchema.safeParse(badTag).success).toBe(false)
    const badId: GameEvent = { ...base, id: 'event_001' }
    expect(eventSchema.safeParse(badId).success).toBe(false)
  })

  it('非脚本事件 weight 为 0 视为错误（永远抽不到）', () => {
    const never: GameEvent = { ...base, weight: 0 }
    expect(checkEventSemantics(never).length).toBeGreaterThan(0)
  })

  it('低于批次门槛即构建失败', () => {
    const tiny = Array.from({ length: BALANCE.content.minEventsBatch - 1 }, (_, index) => ({
      ...base,
      id: `evt_test_${String(index).padStart(3, '0')}`,
    })) as GameEvent[]
    expect(() => validateEvents(tiny)).toThrow()
  })

  it('主题配额：7 类每类至少 2 条（docs/05 §2.2）', () => {
    const tags = new Map<string, number>()
    for (const event of loadPack().events) tags.set(event.tag, (tags.get(event.tag) ?? 0) + 1)
    for (const tag of ['客户与现金流', '完美主义', '追风口', '健康透支', '工具与AI依赖', '合规与风险', '竞争与平台']) {
      expect(tags.get(tag) ?? 0).toBeGreaterThanOrEqual(BALANCE.content.minPerTag)
    }
  })

  it('主题配额与 docs/05 §2.2 完全一致（12/7/7/6/7/6/5 = 50）', () => {
    const want: Record<string, number> = {
      客户与现金流: 15,
      完美主义: 7,
      追风口: 7,
      // 迭代 P1-2：+2 连锁对（现金 +2、平台 +2）+ 独立 2 条（现金 13、工具 8）
      健康透支: 6,
      工具与AI依赖: 8,
      合规与风险: 6,
      竞争与平台: 7,
    }
    const tags = new Map<string, number>()
    for (const event of loadPack().events) tags.set(event.tag, (tags.get(event.tag) ?? 0) + 1)
    expect(loadPack().events).toHaveLength(56)
    for (const [tag, count] of Object.entries(want)) expect(tags.get(tag) ?? 0, tag).toBe(count)
  })

  it('每条事件都有现实注解，且三关都有足够可抽池', () => {
    const events = loadPack().events
    for (const event of events) expect(event.annotation, event.id).toBeTruthy()
    // 迭代 P1-3/B：三关都要有足够可抽池
    const inStage = (stage: number): number =>
      events.filter((event) => event.stageRange[0] <= stage && event.stageRange[1] >= stage).length
    expect(inStage(1)).toBeGreaterThanOrEqual(25)
    expect(inStage(2)).toBeGreaterThanOrEqual(25)
    expect(inStage(3)).toBeGreaterThanOrEqual(25)
  })

  it('现实注解统一使用玩家术语，未解释的 OPC 缩写被拒绝', () => {
    const bad = { ...base, annotation: 'OPC 的第一课，是学会报价。' }
    expect(checkEventSemantics(bad).some((problem) => problem.includes('请写「一人公司」'))).toBe(true)
    for (const event of loadPack().events) expect(event.annotation, event.id).not.toMatch(/\bOPC\b/)
  })

  it('文案表：每个 *Key 都能取到文本，且渲染结果不含缺失标记', () => {
    const pack = loadPack()
    const keys: string[] = []
    const walk = (value: unknown, depth = 0): void => {
      if (depth > 6 || value === null || typeof value !== 'object') return
      for (const [field, inner] of Object.entries(value as Record<string, unknown>)) {
        if (field.endsWith('Key') && typeof inner === 'string') keys.push(inner)
        else walk(inner, depth + 1)
      }
    }
    for (const group of [pack.classes, pack.talents, pack.tools, pack.skills, pack.staff, pack.orders, pack.stages, pack.endings, pack.actions]) walk(group)
    for (const key of keys) {
      const text = t(key, { target: 1, n: 1, day: 1, name: 'x', list: 'y', cash: 1, energy: 1, days: 1, mult: 1, q: 1, done: 1, total: 2, summary: '' })
      expect(hasMissingCopy(text), key).toBe(false)
    }
    expect(Object.keys(TEXTS).length).toBeGreaterThan(120)
  })
})
