import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { loadPack, validatePack } from '../src/content/pack'
import { BALANCE } from '../src/core/balance'

const pack = loadPack()

try {
  validatePack(pack)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

/**
 * 死文案检查。UI 里大量按键名前缀动态取文案（`tx.res.${key}`、`nameKey + '.desc'`），
 * 因此逐 key 判定噪音太大：命名空间完全没被引用 = 硬失败，单个键没被引用 = 提示。
 */
const sources: string[] = []
function walk(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full)
    else if (/\.(ts|tsx)$/.test(entry)) sources.push(readFileSync(full, 'utf8'))
  }
}
walk(join(process.cwd(), 'src'))
const code = sources.join('\n')

const namespaces = new Set<string>()
for (const key of Object.keys(pack.texts)) {
  if (!key.startsWith('tx.')) continue
  namespaces.add(key.split('.')[1]!)
}

const orphans: string[] = []
const unused: string[] = []
for (const ns of namespaces) {
  const prefix = `tx.${ns}.`
  const namespaceUsed = code.includes(prefix) || code.includes(`'${ns}'`)
  if (!namespaceUsed) orphans.push(`文案命名空间未被引用：${prefix}*`)
  for (const key of Object.keys(pack.texts)) {
    if (!key.startsWith(prefix)) continue
    if (!code.includes(key) && !code.includes(`'${key.slice(0, key.lastIndexOf('.') + 1)}'`)) unused.push(key)
  }
}

if (orphans.length > 0) {
  console.error(`内容校验未通过：\n` + orphans.map((problem) => `  · ${problem}`).join('\n'))
  process.exit(1)
}

console.log(
  `内容包校验通过：事件 ${pack.events.length}/${BALANCE.content.minEvents} 条，文案 ${Object.keys(pack.texts).length} 条`,
)
if (unused.length > 0) {
  console.log(`提示：${unused.length} 个文案键暂无引用（多语言或后续批次预备文案）`)
  console.log('  ' + unused.slice(0, 12).join(', ') + (unused.length > 12 ? ' …' : ''))
}
