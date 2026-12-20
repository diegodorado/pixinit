// Game Boy games of your own, kept in this browser (IndexedDB) to play again from the games list:
// the file, its title, and the last frame seen as its cover. A game loaded twice is kept once.

export interface SavedRom {
  /** The file's SHA-1, in hex. */
  id: string
  title: string
  data: ArrayBuffer
  /** The last frame seen: a shade per pixel (0 lightest), 160 x 144. */
  cover?: Uint8Array
  /** When last played (ms since the epoch): the list is newest first. */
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
  (await run<SavedRom[]>('readonly', (s) => s.getAll())).sort((a, b) => b.played - a.played)

export const getRom = (id: string) => run<SavedRom | undefined>('readonly', (s) => s.get(id))

/** Keep a game (or mark one kept as just played, its cover kept). */
export async function saveRom(data: ArrayBuffer, title: string): Promise<SavedRom> {
  const id = hex(await crypto.subtle.digest('SHA-1', data))
  const old = await getRom(id)
  const rom: SavedRom = { id, title, data, cover: old?.cover, played: Date.now() }
  await run('readwrite', (s) => s.put(rom))
  return rom
}

export async function setCover(id: string, cover: Uint8Array) {
  const rom = await getRom(id)
  if (rom) await run('readwrite', (s) => s.put({ ...rom, cover }))
}

export const deleteRom = (id: string) => run('readwrite', (s) => s.delete(id))
