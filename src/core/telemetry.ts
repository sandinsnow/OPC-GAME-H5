import type { ResourceKey } from './types'

/** 埋点契约（docs/04 §9）。白名单类型：字段之外的数据一律不发（NFR-PRIV-1）。 */
export type AnalyticsEvent =
  | { n: 'session_start'; p: { via: 'direct' | 'share' | 'search'; hasSave: boolean } }
  | { n: 'role_created'; p: { classId: string; talentId: string; dayLength: number } }
  | { n: 'day_end'; p: { day: number; stage: number; res: Record<ResourceKey, number>; cards: string[] } }
  | { n: 'event_resolved'; p: { eventId: string; choice: number; source: 'preset' | 'ai' } }
  | { n: 'stage_end'; p: { stage: number; done: number; from: number; to: number } }
  | { n: 'auto_run'; p: { days: number } }
  | { n: 'game_end'; p: { endingId: string; days: number; income: number } }
  | { n: 'share_clicked'; p: { endingId: string } }
  | { n: 'ai_fallback'; p: { reason: string } }
  | { n: 'save_error'; p: { kind: 'quota' | 'broken' | 'incompatible' } }

export interface TelemetryPort {
  track(event: AnalyticsEvent): void
}

export const NOOP_TELEMETRY: TelemetryPort = { track: () => undefined }
