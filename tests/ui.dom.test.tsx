// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { GameStore } from '../src/app/store'
import { loadPack } from '../src/content/pack'
import { MemoryStorage, readSave } from '../src/core/saveSystem'
import { NOOP_TELEMETRY } from '../src/core/telemetry'
import type { GameEvent } from '../src/core/types'
import { createWebStorage } from '../src/platform/storage'
import { App } from '../src/ui/App'

const pack = loadPack()
const mountedHosts: HTMLElement[] = []

class DelayedStorage extends MemoryStorage {
  private writes = 0
  override async set(key: string, value: string): Promise<void> {
    const delay = this.writes++ === 0 ? 40 : 0
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
    await super.set(key, value)
  }
}

afterEach(() => {
  for (const host of mountedHosts.splice(0)) render(null, host)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** signals 的渲染在微任务里批量提交，断言前先推一帧 */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function mount(storage = new MemoryStorage()): { host: HTMLElement; store: GameStore } {
  const store = new GameStore(pack, { storage, telemetry: NOOP_TELEMETRY, now: () => 1000 })
  store.newGame('cls_tech', pack.classes[0]!.talents[0]!, '测试')
  const host = document.createElement('div')
  host.id = 'app'
  mountedHosts.push(host)
  document.body.replaceChildren(host)
  render(<App store={store} pack={pack} />, host)
  return { host, store }
}

function showEvent(store: GameStore, event: GameEvent): void {
  store.state.value = {
    ...store.state.value!,
    phase: 'awaitEvent',
    pendingEvent: { event, preview: { hints: [], hasRisk: event.choices.some((choice) => choice.risk !== undefined) } },
  }
}

const buttons = (host: HTMLElement): HTMLButtonElement[] => Array.from(host.querySelectorAll('button'))

describe('UI 冒烟（DOM 路线的核心收益，docs/03 §4）', () => {
  it('开局即渲染 6 项资源、3 个时段与行动卡，且没有缺失文案', () => {
    const { host } = mount()
    const text = host.textContent ?? ''
    for (const label of ['现金', '精力', '信誉', '流量', '知识资产', '合规']) expect(text).toContain(label)
    for (const slot of ['上午', '下午', '晚间']) expect(text).toContain(slot)
    expect(text).toContain('结束本日')
    expect(text).not.toContain('⟨')
    expect(host.querySelectorAll('.card').length).toBeGreaterThanOrEqual(6)
    expect(host.querySelectorAll('.res').length).toBe(6)
  })

  it('第 3 关横幅显示「扩张期」（迭代 P1-3/B）', async () => {
    const { host, store } = mount()
    store.state.value = { ...store.state.value!, stage: 3 as 1 | 2 | 3, day: 111 }
    await tick()
    const text = host.textContent ?? ''
    expect(text).toContain('第 3 关')
    expect(text).toContain('扩张期')
    expect(text).not.toContain('⟨')
  })

  it('信誉不够的订单档位灰显并明示差距，达标后不再出现（2026-12-31 审查 P0）', async () => {
    const { host, store } = mount()
    store.state.value = { ...store.state.value!, res: { ...store.state.value!.res, reputation: 40 } }
    await tick()
    const text = host.textContent ?? ''
    expect(text).toContain('信誉不够，还接不到的单')
    expect(text).toContain('信誉 ≥65（还差 25）')
    expect(host.querySelectorAll('.order-locked').length).toBeGreaterThanOrEqual(1)
    store.state.value = { ...store.state.value!, res: { ...store.state.value!.res, reputation: 90 } }
    await tick()
    expect(host.textContent ?? '').not.toContain('信誉不够，还接不到的单')
  })

  it('第二关背景按需加载并替换首屏背景', async () => {
    let requested = ''
    class MockImage {
      onload: (() => void) | null = null
      private source = ''
      get src(): string {
        return this.source
      }
      set src(value: string) {
        this.source = value
        requested = value
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', MockImage)
    try {
      const { host, store } = mount()
      await tick()
      expect(requested).toBe('')
      expect(host.querySelector('.app')?.getAttribute('style')).toContain('stage-1.svg')

      store.state.value = { ...store.state.value!, stage: 2 }
      await vi.waitFor(() => expect(requested).toContain('stage-2.svg'))
      await vi.waitFor(() => expect(host.querySelector('.app')?.getAttribute('style')).toContain('stage-2.svg'))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('点「结束本日」进入事件等待态，天数尚未推进（事件先于新的一天）', async () => {
    const { host, store } = mount()
    const dayBefore = store.state.value?.day ?? 0
    const end = buttons(host).find((button) => (button.textContent ?? '').includes('结束本日'))
    expect(end).toBeDefined()
    end?.click()
    await tick()
    expect(store.state.value?.pendingEvent?.event.id).toBe('evt_cashflow_001')
    expect(store.state.value?.day).toBe(dayBefore)
    expect(store.screen.value).toBe('game')
  })

  it('中文长段落原文呈现，不做截断；选项按钮可读', async () => {
    const { host, store } = mount()
    const event = pack.events.find((item) => item.id === 'evt_cashflow_001')!
    showEvent(store, event)
    await tick()
    const text = host.textContent ?? ''
    expect(text).toContain(event.description.slice(0, 16))
    expect(text).toContain(event.title)
    expect(text).not.toContain('⟨')
    for (const choice of event.choices) expect(text).toContain(choice.text)
  })

  it('可访问性底线：模态有 dialog 语义，资源数值走 live region', async () => {
    const { host, store } = mount()
    showEvent(store, pack.events[0]!)
    await tick()
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.querySelector('[aria-modal="true"]')).not.toBeNull()
    expect(host.querySelectorAll('[aria-live]').length).toBeGreaterThan(0)
    expect(buttons(host).length).toBeGreaterThan(2)
  })

  it('接单、订阅与时段安排会立即写入存档', async () => {
    const storage = new MemoryStorage()
    const { store } = mount(storage)
    await vi.waitFor(async () => expect((await readSave(storage, pack, 1000)).kind).toBe('ok'))

    store.state.value = {
      ...store.state.value!,
      orders: [{
        id: 'ord_offer', specId: 'ord_small_001', clientKey: 'tx.client.small', price: 1000,
        workTotal: 60, workDone: 0, expectedQuality: 40, acceptedDay: 0, deadlineDay: 3,
        status: 'offered', reworks: 0, prepaid: 0,
      }],
    }
    store.accept('ord_offer', false)
    store.subscribe('tl_finance')
    store.place(0, { cardId: 'rest' })

    await vi.waitFor(async () => {
      const loaded = await readSave(storage, pack, 1000)
      expect(loaded.kind).toBe('ok')
      if (loaded.kind !== 'ok') return
      expect(loaded.state.orders.find((order) => order.id === 'ord_offer')?.status).toBe('active')
      expect(loaded.state.tools).toContain('tl_finance')
      expect(loaded.state.slots[0]).toEqual({ cardId: 'rest' })
    })
  })

  it('存档写入串行化，较慢的旧快照不会覆盖较新的状态', async () => {
    const storage = new DelayedStorage()
    const { store } = mount(storage)
    store.state.value = {
      ...store.state.value!,
      orders: [{
        id: 'ord_offer', specId: 'ord_small_001', clientKey: 'tx.client.small', price: 1000,
        workTotal: 60, workDone: 0, expectedQuality: 40, acceptedDay: 0, deadlineDay: 3,
        status: 'offered', reworks: 0, prepaid: 0,
      }],
    }
    store.accept('ord_offer', false)
    store.place(0, { cardId: 'rest' })

    await vi.waitFor(async () => {
      const loaded = await readSave(storage, pack, 1000)
      expect(loaded.kind).toBe('ok')
      if (loaded.kind === 'ok') {
        expect(loaded.state.orders[0]?.status).toBe('active')
        expect(loaded.state.slots[0]).toEqual({ cardId: 'rest' })
      }
    })
  })

  it('破产终局会立即落盘，刷新后不会回到未结束状态', async () => {
    const storage = new MemoryStorage()
    const { store } = mount(storage)
    await vi.waitFor(async () => expect((await readSave(storage, pack, 1000)).kind).toBe('ok'))
    store.state.value = { ...store.state.value!, res: { ...store.state.value!.res, cash: -3001 } }
    store.endDay()

    await vi.waitFor(async () => {
      const loaded = await readSave(storage, pack, 1000)
      expect(loaded.kind).toBe('ok')
      if (loaded.kind === 'ok') {
        expect(loaded.state.phase).toBe('ended')
        expect(loaded.state.endingId).toBe('ed_bankrupt')
      }
    })
  })

  it('事件弹窗把 Tab 焦点限制在对话框内', async () => {
    const { host, store } = mount()
    showEvent(store, pack.events[0]!)
    await tick()
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button, summary')).filter((element) => element.tabIndex >= 0)
    const first = focusable[0]!
    const last = focusable[focusable.length - 1]!
    await vi.waitFor(() => expect(document.activeElement).toBe(first))

    last.focus()
    const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    last.dispatchEvent(forward)
    expect(forward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(first)

    const backward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    first.dispatchEvent(backward)
    expect(backward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)
  })

  it('浏览器存储都不可写时返回失败，但当前会话仍保留内存态', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })
    vi.stubGlobal('indexedDB', undefined)
    const storage = createWebStorage()
    await expect(storage.set('opc.test', 'value')).rejects.toThrow()
    expect(await storage.get('opc.test')).toBe('value')
  })

  it('关卡结算页与结局页在没有存档数据时也不会渲染出缺失键', async () => {
    const { host, store } = mount()
    store.screen.value = 'ending'
    await tick()
    const text = host.textContent ?? ''
    expect(text).not.toContain('⟨')
    store.screen.value = 'settings'
    await tick()
    expect((host.textContent ?? '').slice(0, 30)).toBeTruthy()
    expect(host.textContent).not.toContain('⟨')
    expect(host.querySelectorAll('input').length).toBe(0)
    expect(buttons(host).length).toBeGreaterThan(3)
  })

  it('帮助页每个板块都有内容，且不含缺失文案键（docs/09 §6）', async () => {
    const { host, store } = mount()
    store.screen.value = 'help'
    await tick()
    const text = host.textContent ?? ''
    expect(text).not.toContain('⟨')
    for (const heading of ['这是什么', '三条容易忽略的规则', '六个数分别是什么', '接入本地模型（可选）', '数据与隐私', '反馈']) {
      expect(text, heading).toContain(heading)
    }
    // 命令细节只在帮助页出现（弹窗文案纪律）
    expect(text).toContain('ollama pull')
    expect(text).toContain('OLLAMA_ORIGINS')
    expect(host.querySelectorAll('.panel').length).toBeGreaterThanOrEqual(6)
  })

  it('日报异常归因：合规低于安全线时给出问题分析与建议（迭代 P1-6）', async () => {
    const { host, store } = mount()
    store.state.value = {
      ...store.state.value!,
      res: { ...store.state.value!.res, compliance: 40, energy: 60 },
    }
    store.endDay()
    await tick()
    // 第 1 天必触发脚本事件：先处理完事件，结算面板（含诊断段）才会弹出
    if (store.state.value?.phase === 'awaitEvent') store.chooseEvent(0)
    await tick()
    const text = host.textContent ?? ''
    expect(text).toContain('问题分析')
    expect(text).toContain('合规低于安全线')
    expect(text).toContain('处理合规')
    expect(text).not.toContain('⟨')
  })

  it('事件处理完弹出当日因果面板：合计与资源条同一份账，明细无缺失文案', async () => {
    const { host, store } = mount()
    const before = { ...store.state.value!.res }
    clickByText(host, '结束本日')
    await tick()
    const event = pack.events.find((item) => item.id === 'evt_cashflow_001')!
    clickByText(host, event.choices[0]!.text.slice(0, 6))
    await tick()
    clickByText(host, '确定')
    await tick()

    expect(store.recap.value).toBe(true)
    const text = host.textContent ?? ''
    expect(text).toContain('第 1 天 · 结算')
    for (const section of ['时间去哪了', '钱', '精力', '订单与事件']) expect(text, section).toContain(section)
    expect(text).toContain(event.title)
    expect(text).not.toContain('⟨')

    // 面板合计 = core 的净变化 = 资源条的真实差值（三者必须是同一个数）
    const result = store.lastResult.value!
    expect(result.resourceDelta.cash ?? 0).toBe(Math.round((store.state.value!.res.cash - before.cash) * 10) / 10)
    const shown = Array.from(host.querySelectorAll('.total')).map((node) => node.textContent ?? '')
    expect(shown.join(' ')).toContain('现金')
    expect(shown.some((line) => line.includes('精力'))).toBe(true)
  })

  it('关闭因果面板后回到可继续经营的界面，且不会重复弹出', async () => {
    const { host, store } = mount()
    clickByText(host, '结束本日')
    await tick()
    const event = pack.events.find((item) => item.id === 'evt_cashflow_001')!
    clickByText(host, event.choices[0]!.text.slice(0, 6))
    await tick()
    clickByText(host, '确定')
    await tick()
    clickByText(host, '继续（第')
    await tick()
    expect(store.recap.value).toBe(false)
    expect(host.textContent ?? '').not.toContain('时间去哪了')
    expect(store.state.value!.day).toBe(2)
  })

  it('技能面板内可直接学习：按钮把学习动作塞进空时段，与点行动卡同一条路径', async () => {
    const { host, store } = mount()
    clickFootEntry(host, '技能')
    await tick()
    const drawer = host.querySelector('.scrim .modal')!
    expect(drawer.textContent).toContain('每关最多新学')

    const rowOf = (name: string): HTMLElement => {
      const rows = Array.from(drawer.querySelectorAll<HTMLElement>('.list-row'))
      return rows.find((row) => (row.textContent ?? '').includes(name))!
    }
    const learnButton = (name: string): HTMLButtonElement =>
      Array.from(rowOf(name).querySelectorAll('button')).find((button) => (button.textContent ?? '').includes('学习这项'))!

    // 现金够、未满级 → 可点，点了之后时段被占用
    learnButton('AI 提示工程').click()
    await tick()
    expect(store.state.value!.slots[0]).toEqual({ cardId: 'learn', skillId: 'sk_prompt' })
    expect(store.state.value!.slots[1]).toBeNull()

    // 时段排满后点按钮只提示，不再写入
    store.state.value = { ...store.state.value!, slots: [{ cardId: 'learn', skillId: 'sk_prompt' }, { cardId: 'rest' }, { cardId: 'content' }] }
    await tick()
    const before = store.toast.value
    learnButton('AI 编码').click()
    await tick()
    expect(store.toast.value).not.toBe(before)
    expect(store.state.value!.slots.every((slot) => slot !== null)).toBe(true)
  })

  it('技能面板按钮的禁用理由与结算判据一致（现金不够 / 已满级）', async () => {
    const { host, store } = mount()
    store.state.value = { ...store.state.value!, res: { ...store.state.value!.res, cash: 100 } }
    clickFootEntry(host, '技能')
    await tick()
    const drawer = host.querySelector('.scrim .modal')!
    const rowOf = (name: string): HTMLElement => {
      const rows = Array.from(drawer.querySelectorAll<HTMLElement>('.list-row'))
      return rows.find((row) => (row.textContent ?? '').includes(name))!
    }
    // AI 编码要 300，现金只有 100 → 按钮禁用并说清为什么
    const codeButton = Array.from(rowOf('AI 编码').querySelectorAll('button'))[0] as HTMLButtonElement
    expect(codeButton.disabled).toBe(true)
    expect(codeButton.textContent).toContain('现金不够')
    // 提示工程成本 0 → 仍然可点
    const promptButton = Array.from(rowOf('AI 提示工程').querySelectorAll('button'))[0] as HTMLButtonElement
    expect(promptButton.disabled).toBe(false)
    expect(promptButton.textContent).toContain('学习这项')
  })

  it('关间休整在界面上有明确提示（恢复加成、不接事件）', async () => {
    const { host, store } = mount()
    store.state.value = { ...store.state.value!, stage: 2, timers: { ...store.state.value!.timers, restDays: 3 } }
    await tick()
    const text = host.textContent ?? ''
    expect(text).toContain('关间休整（还剩 3 天）')
    expect(text).toContain('不接事件')
    expect(text).not.toContain('⟨')
  })
})

function clickByText(host: HTMLElement, part: string): void {
  const hit = buttons(host).find((button) => (button.textContent ?? '').includes(part))
  if (!hit) throw new Error(`找不到包含「${part}」的按钮`)
  hit.click()
}

/** 底部入口要精确匹配：「技能」会误命中行动卡「学习」的描述里的「技能经验」 */
function clickFootEntry(host: HTMLElement, text: string): void {
  const hit = buttons(host).find((button) => (button.textContent ?? '').trim() === text)
  if (!hit) throw new Error(`找不到脚部入口「${text}」`)
  hit.click()
}
