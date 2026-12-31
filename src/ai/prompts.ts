import { BALANCE } from '../core/balance'
import { EVENT_TAGS } from '../core/types'
import type { GameEvent } from '../core/types'

/**
 * 提示词模板（docs/06 §5）。这里是给模型看的文本，不是给玩家看的文本，
 * 因此不占用文案表；数值范围与 JSON 形状必须与 eventSchema 保持一致。
 */
export const EVENT_SYSTEM_PROMPT = [
  '你是文字模拟经营游戏《一人公司》的事件生成器。只输出一个 JSON 对象，不要解释，不要代码块。',
  '硬规则：',
  '- 事件必须发生在「个体经营」的真实场景里，不虚构现实中不会发生的情况',
  '- 2~3 个选项，每个选项必须同时有得有失，禁止出现无损的正确答案',
  '- 选项之间是不同的价值取向（现金/时间/口碑/底线），不是「好/中/坏」',
  `- 数值范围：cash ∈ ${JSON.stringify(BALANCE.money.clamp.cash)}, energy ∈ ${JSON.stringify(BALANCE.money.clamp.energy)}, reputation ∈ ${JSON.stringify(BALANCE.money.clamp.reputation)}, traffic ∈ ${JSON.stringify(BALANCE.money.clamp.traffic)}, knowledge ∈ ${JSON.stringify(BALANCE.money.clamp.knowledge)}, compliance ∈ ${JSON.stringify(BALANCE.money.clamp.compliance)}`,
  '- 全部中文：描述 ≤120 字，选项 ≤18 字，反馈 ≤60 字；口语、克制、不煽情、不用 emoji',
  `- JSON 形状：{"id":"ai_<slug>","title":"…","tag":"${EVENT_TAGS.join('|')}","stageRange":[1,2],"weight":10,"description":"…","choices":[{"text":"…","effects":{…},"feedback":"…"}]}`,
].join('\n')

export interface EventPromptContext {
  profession: string
  track?: string
  stage: number
  stageName: string
  day: number
  cash: number
  energy: number
  reputation: number
  traffic: number
  knowledge: number
  compliance: number
  statusFlags: string[]
  recentChoices: string[]
  usedTags: string[]
}

/**
 * 只携带游戏内状态，不带任何真实身份信息（docs/06 §2.3 第 3 条）。
 * recentChoices 让模型能「针对玩家的毛病再来一刀」。
 */
export function buildEventPrompt(ctx: EventPromptContext): string {
  return [
    `当前局面：职业=${ctx.profession}，赛道=${ctx.track ?? '未定'}，第 ${ctx.stage} 关（${ctx.stageName}），第 ${ctx.day} 天。`,
    `现金 ${Math.round(ctx.cash)} 元 · 精力 ${Math.round(ctx.energy)}/100 · 信誉 ${Math.round(ctx.reputation)} · 流量 ${Math.round(ctx.traffic)} · 知识 ${Math.round(ctx.knowledge)} · 合规 ${Math.round(ctx.compliance)}`,
    `状态：${ctx.statusFlags.length > 0 ? ctx.statusFlags.join('、') : '无'}`,
    `最近 5 次选择：${ctx.recentChoices.join('；') || '（尚无）'}`,
    `本关已出现过的主题：${ctx.usedTags.join('、') || '无'}——请换一个方向，别重复同类。`,
    '生成 1 个事件。',
  ].join('\n')
}

export const CLIENT_BRIEF_SYSTEM = '你扮演 OPC 模拟游戏中的客户。只输出 JSON：{"title":"","body":"","budget":0,"deadlineDays":0,"expectedQuality":0}。body ≤160 字，克制、具体、不带营销腔。'

export const NPC_LINE_SYSTEM = '你把游戏中 NPC 的一句话改写成更口语的版本。只输出文本，≤60 字，不加引号，不加解释。'

export const REVIEW_NOTE_SYSTEM = '你是游戏结局复盘的点评者。只输出一句 ≤80 字的点评，指出一个可执行的事实，不做道德评判，不用第二人称指责。'

export type PromptKind = 'event' | 'clientBrief' | 'npcLine' | 'reviewNote'

export function systemFor(kind: PromptKind): string {
  switch (kind) {
    case 'clientBrief':
      return CLIENT_BRIEF_SYSTEM
    case 'npcLine':
      return NPC_LINE_SYSTEM
    case 'reviewNote':
      return REVIEW_NOTE_SYSTEM
    default:
      return EVENT_SYSTEM_PROMPT
  }
}

export function annotationKeyFor(event: GameEvent): string {
  return `ai.annotation.${event.id}`
}
