// Game Boy games of your own, kept in this browser (IndexedDB) to play again from the games list:
// the file, its title, and the last frame seen as its cover. A game loaded twice is kept once.

export interface SavedRom {
  /** The file's SHA-1, in hex. */
  id: string
  title: string
  /** A Blob, so that listing the games doesn't read them all (those kept before are whole). */
  data: Blob | ArrayBuffer
  /** The last frame seen (never played, its title screen): a shade per pixel (0 lightest), 160 x 144. */
  cover?: Uint8Array
  /** Its title screen was looked for, and there was none. */
  noCover?: boolean
  /** When last played (ms since the epoch), 0 if never: the list is newest first, then by title. */
  played: number
}

const DB = 'pixinit-gb'
const STORE = 'roms'

let db: Promise<IDBDatabase> | null = null
const open = () =>
  (db ??= new Promise((resolve, reject) => {
    const q = indexedDB.open(DB, 1)
    q.onupgradeneeded = () => q.result.createObjectStore(STORE, { keyPath: 'id' })
    q.onsuccess = () => resolve(q.result)
    q.onerror = () => reject(q.error)
  }))

const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => {
  const s = (await open()).transaction(STORE, mode).objectStore(STORE)
  return new Promise<T>((resolve, reject) => {
    const q = f(s)
    q.onsuccess = () => resolve(q.result)
    q.onerror = () => reject(q.error)
  })
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

export const listRoms = async () =>
  (await run<SavedRom[]>('readonly', (s) => s.getAll())).sort(
    (a, b) => b.played - a.played || a.title.localeCompare(b.title, undefined, { numeric: true }),
  )

export const getRom = (id: string) => run<SavedRom | undefined>('readonly', (s) => s.get(id))

const idOf = async (data: ArrayBuffer) => hex(await crypto.subtle.digest('SHA-1', data))

/** Keep a game just played (one kept already keeps its title and its cover). */
export async function saveRom(data: ArrayBuffer, title: string): Promise<SavedRom> {
  const id = await idOf(data)
  const old = await getRom(id)
  const rom: SavedRom = {
    id,
    title: old?.title ?? title,
    data: new Blob([data]),
    cover: old?.cover,
    played: Date.now(),
  }
  await run('readwrite', (s) => s.put(rom))
  return rom
}

/** Keep a game to play later; one kept already stays as it is. */
export async function addRom(data: ArrayBuffer, title: string): Promise<{ id: string; added: boolean }> {
  const id = await idOf(data)
  if (await run('readonly', (s) => s.getKey(id))) return { id, added: false }
  await run('readwrite', (s) => s.put({ id, title, data: new Blob([data]), played: 0 } satisfies SavedRom))
  return { id, added: true }
}

/** Change a game kept, in one go: nothing else changes it in between. */
const change = async (id: string, f: (rom: SavedRom) => SavedRom | null) => {
  const s = (await open()).transaction(STORE, 'readwrite').objectStore(STORE)
  return new Promise<void>((resolve, reject) => {
    s.transaction.oncomplete = () => resolve()
    s.transaction.onabort = () => reject(s.transaction.error)
    const q = s.get(id)
    q.onsuccess = () => {
      const next = q.result && f(q.result)
      if (next) s.put(next)
    }
  })
}

export const setCover = (id: string, cover: Uint8Array) => change(id, (rom) => ({ ...rom, cover }))

/** The cover made for a game (null: none could be), unless it got one of its own meanwhile. */
export const setMadeCover = (id: string, cover: Uint8Array | null) =>
  change(id, (rom) => (rom.cover ? null : cover ? { ...rom, cover } : { ...rom, noCover: true }))

export const deleteRom = (id: string) => run('readwrite', (s) => s.delete(id))
