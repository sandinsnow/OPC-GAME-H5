import type { RngState } from './types'

/**
 * sfc32：快、短周期足够、状态可序列化（docs/04 §2 要求存档能续随机序列）。
 * 规则（ADR-007）：一局之内 RNG 调用顺序必须固定，否则重放会发散。
 */
const WARMUP = 12

export function seedRng(seed: number): RngState {
  // splitmix32 展开种子，避免相邻种子高度相关
  let s = seed >>> 0
  const out: number[] = []
  for (let i = 0; i < 4; i++) {
    s = (s + 0x9e3779b9) >>> 0
    let z = s
    z = Math.imul(z ^ (z >>> 15), z | 1) >>> 0
    z = Math.imul(z ^ (z >>> 13), z | 1) >>> 0
    out.push((z ^ (z >>> 16)) >>> 0)
  }
  const rng = createRng({ a: out[0]!, b: out[1]!, c: out[2]!, d: out[3]! })
  for (let i = 0; i < WARMUP; i++) rng.next()
  return rng.export()
}

export interface Rng {
  next(): number
  int(maxExclusive: number): number
  range(minInclusive: number, maxInclusive: number): number
  chance(p: number): boolean
  pick<T>(list: readonly T[]): T
  shuffle<T>(list: T[]): T[]
  export(): RngState
}

export function createRng(state: RngState): Rng {
  let { a, b, c, d } = state

  const next = (): number => {
    a >>>= 0
    b >>>= 0
    c >>>= 0
    d >>>= 0
    let t = (a + b) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 4)) | 0
    c = (c << 1) | (c >>> 31)
    d = (d + 1) | 0
    t = (t + d) | 0
    c = (c + t) | 0
    return (t >>> 0) / 4294967296
  }

  return {
    next,
    int: (maxExclusive) => Math.floor(next() * maxExclusive),
    range: (minInclusive, maxInclusive) => minInclusive + Math.floor(next() * (maxInclusive - minInclusive + 1)),
    chance: (p) => next() < p,
    pick<T>(list: readonly T[]): T {
      return list[Math.floor(next() * list.length)] as T
    },
    shuffle<T>(list: T[]): T[] {
      const out = list.slice()
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1))
        const tmp = out[i]!
        out[i] = out[j]!
        out[j] = tmp
      }
      return out
    },
    export: () => ({ a, b, c, d }),
  }
}
