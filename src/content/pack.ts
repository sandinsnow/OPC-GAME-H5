import { BALANCE } from '../core/balance'
import type {
  ActionCard,
  ClassSpec,
  EndingRule,
  GameEvent,
  OrderSpec,
  SkillSpec,
  StageSpec,
  StaffDeptSpec,
  TalentSpec,
  ToolSpec,
} from '../core/types'
import { ACTIONS } from './actions'
import { CLASSES } from './classes'
import { ENDINGS, TERMINAL_KEYS } from './endings'
import { EVENTS } from './events'
import { ORDERS } from './orders'
import { validateEvents } from './schema'
import { SKILLS } from './skills'
import { STAFF } from './staff'
import { STAGES } from './stages'
import { TALENTS } from './talents'
import { TEXTS } from './texts'
import { TOOLS } from './tools'

import type { ContentPack } from '../core/types'

export type { ContentPack }

export function loadPack(): ContentPack {
  return {
    version: BALANCE.contentVersion,
    classes: CLASSES,
    talents: TALENTS,
    actions: ACTIONS,
    orders: ORDERS,
    tools: TOOLS,
    skills: SKILLS,
    staff: STAFF,
    events: EVENTS,
    stages: STAGES,
    endings: ENDINGS,
    terminals: TERMINAL_KEYS,
    texts: TEXTS,
  }
}

/** 构建期与 CI 调用；任何一条不通过直接抛错，产物不允许带病上线 */
export function validatePack(pack: ContentPack): void {
  const problems: string[] = []

  validateEvents(pack.events)

  // 结局表：必须有且只有一个兜底，且按 order 升序求值（docs/05 §1 第 6 条）
  const fallbacks = pack.endings.filter((rule) => rule.requires.length === 0)
  if (fallbacks.length !== 1) problems.push(`结局表兜底数量应为 1，实际 ${fallbacks.length}`)
  const sorted = [...pack.endings].sort((a, b) => a.order - b.order)
  if (sorted[sorted.length - 1]?.requires.length !== 0) problems.push('最后一条结局规则必须是兜底（requires 为空）')

  // id 唯一
  for (const list of [pack.classes, pack.talents, pack.tools, pack.skills, pack.staff, pack.orders]) {
    const ids = list.map((item) => item.id)
    const dup = ids.filter((id, index) => ids.indexOf(id) !== index)
    if (dup.length > 0) problems.push(`id 重复：${dup.join(', ')}`)
  }

  // 关卡目标与职业天赋引用必须存在
  for (const cls of pack.classes) {
    for (const talentId of cls.talents) {
      const talent = pack.talents.find((item) => item.id === talentId)
      if (!talent) problems.push(`${cls.id} 引用了不存在的天赋 ${talentId}`)
      else if (talent.classId !== cls.id) problems.push(`天赋 ${talentId} 的 classId 与职业不匹配`)
    }
    const missing = (['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance'] as const).filter(
      (key) => cls.start[key] === undefined,
    )
    if (missing.length > 0) problems.push(`${cls.id} 初始资源缺少 ${missing.join(', ')}`)
  }

  // 所有 *Key 文案键必须已登记（缺失方向；「未被引用」的死文案检查在 scripts/content-check.ts，
  // 因为那需要读源码文件，而 validatePack 也会在浏览器里运行）
  const keys: string[] = []
  const collect = (value: unknown, depth = 0): void => {
    if (depth > 6 || value === null || typeof value !== 'object') return
    for (const [field, inner] of Object.entries(value as Record<string, unknown>)) {
      if (field.endsWith('Key') && typeof inner === 'string') keys.push(inner)
      else collect(inner, depth + 1)
    }
  }
  for (const group of [pack.classes, pack.talents, pack.tools, pack.skills, pack.staff, pack.orders, pack.stages, pack.endings, pack.actions]) {
    collect(group)
  }
  for (const key of new Set(keys)) {
    if (!(key in pack.texts)) problems.push(`文案键缺失：${key}`)
  }

  if (problems.length > 0) {
    throw new Error(`内容包校验未通过（${problems.length} 项）：\n` + problems.map((p) => `  · ${p}`).join('\n'))
  }
}
