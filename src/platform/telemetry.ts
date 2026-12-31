import { NOOP_TELEMETRY, type AnalyticsEvent, type TelemetryPort } from '../core/telemetry'

declare global {
  interface Window {
    plausible?: (name: string, options?: { props?: Record<string, unknown> }) => void
  }
}

/**
 * 埋点适配（docs/09 §4）。
 * 只发字段白名单内的事件；开发环境默认关闭（VITE_TELEMETRY=off）。
 */
export function createTelemetry(): TelemetryPort {
  const enabled = import.meta.env.VITE_TELEMETRY === 'on'
  if (!enabled || typeof window === 'undefined') return NOOP_TELEMETRY

  return {
    track(event: AnalyticsEvent): void {
      try {
        window.plausible?.(event.n, { props: event.p as Record<string, unknown> })
      } catch {
        /* 埋点失败绝不影响玩法 */
      }
    },
  }
}
