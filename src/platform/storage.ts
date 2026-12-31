import type { StoragePort } from '../core/saveSystem'

/**
 * 浏览器存储适配（docs/04 §8）。
 * 主：localStorage；配额或隐私模式失败时降级到 IndexedDB；两者都不可用则返回内存态（游戏照玩，只是刷新会丢）。
 */
const IDB_NAME = 'opc-game'
const IDB_STORE = 'kv'

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openIdb()
  if (!db) return null
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const request = tx.objectStore(IDB_STORE).get(key)
      request.onsuccess = () => resolve(typeof request.result === 'string' ? request.result : null)
      request.onerror = () => resolve(null)
    })
  } catch {
    return null
  } finally {
    db.close()
  }
}

async function idbSet(key: string, value: string): Promise<void> {
  const db = await openIdb()
  if (!db) throw new Error('IndexedDB unavailable')
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).put(value, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'))
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'))
    })
  } finally {
    db.close()
  }
}

async function idbRemove(key: string): Promise<void> {
  const db = await openIdb()
  if (!db) return
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB remove failed'))
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB remove aborted'))
    })
  } finally {
    db.close()
  }
}

const memory = new Map<string, string>()

export function createWebStorage(): StoragePort {
  const available = (() => {
    try {
      const probe = '__opc_probe__'
      localStorage.setItem(probe, '1')
      localStorage.removeItem(probe)
      return true
    } catch {
      return false
    }
  })()

  return {
    async get(key) {
      if (available) {
        const value = localStorage.getItem(key)
        if (value !== null) return value
      }
      const fromIdb = await idbGet(key)
      return fromIdb ?? memory.get(key) ?? null
    },
    async set(key, value) {
      memory.set(key, value)
      if (available) {
        try {
          localStorage.setItem(key, value)
          return
        } catch {
          /* 配额或隐私模式：继续往下走 IDB */
        }
      }
      await idbSet(key, value)
    },
    async remove(key) {
      memory.delete(key)
      if (available) {
        try {
          localStorage.removeItem(key)
        } catch {
          /* 继续尝试清理 IndexedDB 中的旧值 */
        }
      }
      await idbRemove(key)
    },
  }
}
