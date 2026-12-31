import type { OrderSpec } from '../core/types'

/** 订单模板（docs/05 §3） */
export const ORDERS: readonly OrderSpec[] = [
  {
    id: 'ord_small_001',
    nameKey: 'tx.order.small',
    clientKey: 'tx.client.small',
    priceMin: 800,
    priceMax: 1600,
    work: 40,
    expectedQuality: 40,
    durationDays: 3,
    requiresReputation: 0,
    allowPrepay: false,
  },
  {
    id: 'ord_mid_001',
    nameKey: 'tx.order.mid',
    clientKey: 'tx.client.mid',
    priceMin: 3000,
    priceMax: 6000,
    work: 120,
    expectedQuality: 52,
    durationDays: 8,
    requiresReputation: 50,
    allowPrepay: true,
  },
  {
    id: 'ord_big_001',
    nameKey: 'tx.order.big',
    clientKey: 'tx.client.big',
    priceMin: 8000,
    priceMax: 15000,
    work: 300,
    expectedQuality: 64,
    durationDays: 18,
    requiresReputation: 65,
    allowPrepay: true,
  },
]

export const ORDER_BY_ID = new Map(ORDERS.map((spec) => [spec.id, spec]))
