export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback
  } catch {
    return fallback
  }
}

export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

const DB = 'reader'
const STORE = 'files'

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function getFile(key: string): Promise<ArrayBuffer | null> {
  try {
    const conn = await db()
    return await new Promise((resolve) => {
      const req = conn.transaction(STORE).objectStore(STORE).get(key)
      req.onsuccess = () => resolve((req.result as ArrayBuffer) ?? null)
      req.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

export async function putFile(key: string, data: ArrayBuffer | null) {
  try {
    const conn = await db()
    await new Promise<void>((resolve) => {
      const tx = conn.transaction(STORE, 'readwrite')
      if (data) tx.objectStore(STORE).put(data, key)
      else tx.objectStore(STORE).delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {}
}
