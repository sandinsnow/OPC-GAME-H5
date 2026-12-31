import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * 文案校验（docs/05 §9、NFR-I18N-1）。
 * 面向用户的中文字面量只允许出现在 src/content/**；其余目录的字符串里出现 CJK 即失败。
 * 注释里的中文不算违规（注释是给开发者看的）。
 */
const ROOT = join(process.cwd(), 'src')
const EXEMPT_DIRS = new Set(['content'])
/** 提示词是给模型看的文本，不是给玩家看的文案，不占用文案表 */
const EXEMPT_FILES = new Set(['src/ai/prompts.ts'])
const CJK = /[㐀-䶿一-鿿぀-ヿ]/

interface Found {
  file: string
  line: number
  text: string
}

function scan(file: string, rel: string): Found[] {
  const hits: Found[] = []
  const raw = readFileSync(file, 'utf8')
  // 开发者断言与异常信息不进文案表：它们不是给玩家看的。
  // 领域枚举值（如事件主题）用行尾 // copy-ok 明确豁免。
  const text = raw
    .split('\n')
    .map((line) => (line.includes('new Error(') || line.includes('copy-ok') ? '' : line))
    .join('\n')
  let line = 1
  let i = 0
  let inBlock = false
  let quote: string | null = null
  let buffer = ''
  let bufferStartLine = 1

  const flush = (): void => {
    if (quote && CJK.test(buffer)) hits.push({ file: rel, line: bufferStartLine, text: buffer.slice(0, 60) })
    buffer = ''
  }

  while (i < text.length) {
    const ch = text[i]!
    const next = text[i + 1]

    if (ch === '\n') {
      line++
      if (!quote) buffer += ch
      i++
      continue
    }

    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false
        i += 2
        continue
      }
      i++
      continue
    }

    if (!quote) {
      if (ch === '/' && next === '/') {
        // 行注释：跳到行尾
        while (i < text.length && text[i] !== '\n') i++
        continue
      }
      if (ch === '/' && next === '*') {
        inBlock = true
        i += 2
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch
        bufferStartLine = line
        buffer = ''
        i++
        continue
      }
      i++
      continue
    }

    // 字符串内部
    if (ch === '\\') {
      buffer += ch + (next ?? '')
      i += 2
      continue
    }
    if (ch === quote) {
      flush()
      quote = null
      i++
      continue
    }
    buffer += ch
    i++
  }
  flush()
  return hits
}

const files: string[] = []
function walk(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (!EXEMPT_DIRS.has(entry)) walk(full)
    } else if (/\.(ts|tsx)$/.test(entry)) files.push(full)
  }
}
walk(ROOT)

const problems = files
  .filter((file) => !EXEMPT_FILES.has(relative(process.cwd(), file).replace(/\\/g, '/')))
  .flatMap((file) => scan(file, relative(process.cwd(), file).replace(/\\/g, '/')))

if (problems.length > 0) {
  console.error(`文案校验未通过（${problems.length} 处硬编码中文）：`)
  for (const problem of problems) console.error(`  · ${problem.file}:${problem.line} → "${problem.text}"`)
  console.error('\n请把这些文本移到 src/content/texts.ts。')
  process.exit(1)
}

console.log(`文案校验通过：${files.length} 个文件无硬编码中文`)
