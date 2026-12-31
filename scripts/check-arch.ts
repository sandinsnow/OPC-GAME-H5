import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * 架构校验（docs/03 §5、§9）。把「逻辑与视图分离」从口头约定变成 CI 阻断。
 * 违规即退出码 1。
 */
const ROOT = join(process.cwd(), 'src')

interface Rule {
  dir: string
  forbidTokens: RegExp[]
  forbidImports: RegExp[]
  allowedImports?: RegExp
}

const RULES: Rule[] = [
  {
    dir: 'core',
    forbidTokens: [/\bdocument\b/, /\bwindow\b/, /\blocalStorage\b/, /\bindexedDB\b/, /\bfetch\(/, /\bDate\.now\(/, /\bMath\.random\(/],
    forbidImports: [/['"]preact/, /['"]@preact/, /['"]\.\.\/ui/, /['"]\.\.\/app/, /['"]\.\.\/platform/, /['"]\.\.\/selectors/, /['"]\.\.\/content/, /['"]phaser/],
  },
  {
    dir: 'content',
    forbidTokens: [/\bdocument\b/, /\bwindow\b/, /\blocalStorage\b/, /\bfetch\(/],
    forbidImports: [/['"]preact/, /['"]@preact/, /['"]\.\.\/ui/, /['"]\.\.\/app/, /['"]\.\.\/platform/, /['"]\.\.\/selectors/, /['"]\.\.\/ai/, /['"]phaser/, /['"]\.\.\/core\/(?!types|balance)/],
  },
  {
    dir: 'selectors',
    forbidTokens: [/\bdocument\b/, /\bwindow\b/, /\blocalStorage\b/, /\bfetch\(/],
    forbidImports: [/['"]preact/, /['"]@preact/, /['"]\.\.\/ui/, /['"]\.\.\/platform/],
  },
  {
    dir: 'ai',
    // ai 层允许 fetch（它是网络端口的使用者），但不允许碰 DOM
    forbidTokens: [/\bdocument\b/, /\bwindow\b/, /\bindexedDB\b/],
    forbidImports: [/['"]preact/, /['"]@preact/, /['"]\.\.\/ui/],
  },
]

const files: string[] = []
function walk(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full)
    else if (/\.(ts|tsx)$/.test(entry)) files.push(full)
  }
}

for (const rule of RULES) {
  const dir = join(ROOT, rule.dir)
  try {
    walk(dir)
  } catch {
    console.log(`（跳过不存在的目录 ${rule.dir}/）`)
  }
}

const problems: string[] = []

for (const file of files) {
  const rel = relative(process.cwd(), file).replace(/\\/g, '/')
  const dirName = rel.split('/')[1] ?? ''
  const rule = RULES.find((item) => item.dir === dirName)
  if (!rule) continue
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)

  lines.forEach((line, index) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
    for (const pattern of rule.forbidTokens) {
      if (pattern.test(line)) {
        problems.push(`${rel}:${index + 1} 禁止使用 ${String(pattern)} → ${trimmed.slice(0, 72)}`)
      }
    }
    for (const pattern of rule.forbidImports) {
      if (pattern.test(line)) {
        problems.push(`${rel}:${index + 1} 不允许的依赖方向 → ${trimmed.slice(0, 72)}`)
      }
    }
  })
}

if (problems.length > 0) {
  console.error(`架构校验未通过（${problems.length} 项）：`)
  for (const problem of problems) console.error('  · ' + problem)
  process.exit(1)
}

console.log(`架构校验通过：${files.length} 个文件，core/content/selectors/ai 未越界`)
