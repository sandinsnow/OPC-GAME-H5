import { useEffect, useRef } from 'preact/hooks'
import type { ComponentChildren, JSX } from 'preact'
import { t } from '../content/texts'
import type { ResourceKey } from '../core/types'

export function Panel(props: { titleKey?: string; children: ComponentChildren }): JSX.Element {
  return (
    <section class="panel">
      {props.titleKey ? <h3>{t(props.titleKey)}</h3> : null}
      {props.children}
    </section>
  )
}

export function Muted(props: { children: ComponentChildren }): JSX.Element {
  return <p class="muted">{props.children}</p>
}

export function Chip(props: { text: string; done?: boolean; kind?: 'main' | 'side' | 'flag' }): JSX.Element {
  return (
    <span class="chip" data-done={String(props.done === true)} data-kind={props.kind ?? 'main'} data-flag={String(props.kind === 'flag')}>
      {props.text}
    </span>
  )
}

export function ProgressBar(props: { percent: number }): JSX.Element {
  return (
    <div class="bar" role="progressbar" aria-valuenow={Math.round(props.percent)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.min(100, Math.max(0, props.percent))}%` }} />
    </div>
  )
}

export function EffectList(props: { effects: { key: ResourceKey; value: number }[] }): JSX.Element {
  return (
    <span class="effects">
      {props.effects.map((effect) => (
        <span class="effect" data-sign={effect.value > 0 ? 'pos' : 'neg'} key={effect.key}>
          {t(`tx.res.${effect.key}`)} {effect.value > 0 ? '+' : effect.value < 0 ? '−' : ''}
          {Math.round(Math.abs(effect.value) * 10) / 10}
        </span>
      ))}
    </span>
  )
}

export function Modal(props: {
  labelledBy: string
  children: ComponentChildren
  onClose?: () => void
  variant?: 'center' | 'drawer' | 'sheet'
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const previousActive = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const inerted: { element: HTMLElement; previous: boolean }[] = []
    let current = node.parentElement
    while (current) {
      for (const sibling of Array.from(current.children)) {
        if (sibling instanceof HTMLElement && !sibling.contains(node)) {
          inerted.push({ element: sibling, previous: sibling.inert })
          sibling.inert = true
        }
      }
      if (current.classList.contains('app')) break
      current = current.parentElement
    }

    const focusable = (): HTMLElement[] =>
      Array.from(node.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, a[href], [tabindex]',
      )).filter((element) => element.tabIndex >= 0)
    node.tabIndex = -1
    ;(focusable()[0] ?? node).focus()

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        props.onClose?.()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusable()
      if (items.length === 0) {
        event.preventDefault()
        node.focus()
        return
      }
      const first = items[0]!
      const last = items[items.length - 1]!
      const active = document.activeElement
      if (event.shiftKey && (active === first || !node.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !node.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      for (const { element, previous } of inerted.reverse()) element.inert = previous
      if (previousActive?.isConnected) previousActive.focus()
    }
  }, [props.onClose])

  return (
    <div class={`scrim ${props.variant ?? 'center'}`} onMouseDown={(event) => {
      if (event.target === event.currentTarget) props.onClose?.()
    }}>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby={props.labelledBy} ref={ref} tabIndex={-1}>
        {props.children}
      </div>
    </div>
  )
}

export function Field(props: {
  labelKey: string
  value: string
  onInput: (value: string) => void
  type?: 'text' | 'password'
  inputMode?: 'text' | 'url' | 'numeric'
  maxlength?: number
  placeholder?: string
}): JSX.Element {
  return (
    <div class="field">
      <label htmlFor={`f-${props.labelKey}`}>{t(props.labelKey)}</label>
      <input
        id={`f-${props.labelKey}`}
        // Preact 的 input JSX 类型是按 type 拆成的联合类型，联合值无法命中单一分支，
        // 这里只做类型层面的收窄，运行时仍按 props.type 渲染
        type={(props.type ?? 'text') as 'text'}
        inputmode={props.inputMode ?? 'text'}
        value={props.value}
        maxlength={props.maxlength}
        placeholder={props.placeholder}
        enterkeyhint="done"
        onInput={(event) => props.onInput((event.target as HTMLInputElement).value)}
      />
    </div>
  )
}

export function Toast(props: {
  message: { key: string; tone: 'info' | 'warn' | 'danger'; params?: Record<string, string | number> } | null
  onHide: () => void
}): JSX.Element | null {
  useEffect(() => {
    if (!props.message) return
    const timer = window.setTimeout(props.onHide, 3200)
    return () => window.clearTimeout(timer)
  }, [props.message, props.onHide])
  if (!props.message) return null
  return (
    <div class="toast" data-tone={props.message.tone} role="status" aria-live="polite">
      {t(props.message.key, props.message.params)}
    </div>
  )
}
