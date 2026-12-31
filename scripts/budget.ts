import { readdirSync, readFileSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join, relative } from 'node:path'

/**
 * 包体预算（docs/03 §7）。红线：首屏传输 ≤ 400 KB gzip；目标 ≤ 200 KB。
 * 近似口径：入口 chunk（含其同步依赖）算首屏，动态 import 的 chunk 与图片按「非首屏」统计。
 */
const DIST = join(process.cwd(), 'dist')
const TARGET_KB = 200
const RED_LINE_KB = 400

const files: { path: string; bytes: number; gzip: number }[] = []
function walk(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full)
    else {
      const buffer = readFileSync(full)
      files.push({ path: relative(process.cwd(), full).replace(/\\/g, '/'), bytes: buffer.length, gzip: gzipSync(buffer, { level: 9 }).length })
    }
  }
}

try {
  walk(DIST)
} catch {
  console.error('没有 dist/，先跑 pnpm build')
  process.exit(1)
}

const entryChunkPattern = /assets\/(index|main)-[^/]+\.js$/
const entry = files.filter((file) => entryChunkPattern.test(file.path))
const entryCss = files.filter((file) => /assets\/index-[^/]+\.css$/.test(file.path))
const firstScreen = [
  ...entry,
  ...entryCss,
  ...files.filter((file) => /assets\/stage-1-[^/]+\.svg$/.test(file.path)),
  ...files.filter((file) => file.path === 'dist/index.html'),
]
const lazy = files.filter((file) => !firstScreen.includes(file))

const kb = (value: number): string => (value / 1024).toFixed(1).padStart(6)

console.log('文件'.padEnd(52), 'gzip KB')
for (const file of files) console.log(file.path.padEnd(52), kb(file.gzip))

const firstScreenKb = firstScreen.reduce((sum, file) => sum + file.gzip, 0) / 1024
const totalKb = files.reduce((sum, file) => sum + file.gzip, 0) / 1024
console.log(`\n首屏传输（入口 HTML+JS+CSS+首屏背景）: ${firstScreenKb.toFixed(1)} KB  目标 ${TARGET_KB} KB  红线 ${RED_LINE_KB} KB`)
console.log(`产物合计: ${totalKb.toFixed(1)} KB（含懒加载 ${lazy.length} 个文件）`)

if (firstScreenKb > RED_LINE_KB) {
  console.error(`超出红线 ${(firstScreenKb - RED_LINE_KB).toFixed(1)} KB`)
  process.exit(1)
}
if (firstScreenKb > TARGET_KB) {
  console.warn(`超出目标但在红线内：+${(firstScreenKb - TARGET_KB).toFixed(1)} KB`)
}
