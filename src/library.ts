// The pattern library: every pattern drawn or imported, kept in this browser (IndexedDB), no
// machine numbers: a pattern and its properties. The featured ones come with the app, read-only.
// Reads are synchronous from memory once loaded; writes go to the database in the background.
import { FEATURED } from './featured.ts'
import { decodeState, type PatternState } from './pattern.ts'

export interface LibraryItem {
  id: string
  name: string
  /** Milliseconds since the epoch. */
  created: number
  updated: number
  state: PatternState
  /** Comes with the app: shown to everyone, never changed (editing it makes a copy). */
  featured?: boolean
}

const DB_NAME = 'pixinit'
const STORE = 'patterns'

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

const openDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' })
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

const copyState = (s: PatternState): PatternState => ({ ...s, cells: s.cells.slice(), threads: [...s.threads] })

export class Library {
  /** Yours, newest first. */
  private own: LibraryItem[] = []
  private featuredItems: LibraryItem[] = []
  private db: IDBDatabase | null = null
  private listeners = new Set<() => void>()

  /** Read what this browser keeps (and decode the featured ones); without a database, in memory only. */
  async load(): Promise<void> {
    this.featuredItems = await Promise.all(
      FEATURED.map(async (f) => ({
        id: f.id,
        name: f.name,
        created: 0,
        updated: 0,
        state: await decodeState(f.state),
        featured: true,
      })),
    )
    try {
      this.db = await openDb()
      const all = await request(this.db.transaction(STORE).objectStore(STORE).getAll())
      this.own = (all as LibraryItem[]).sort((a, b) => b.created - a.created)
    } catch (e) {
      console.error('The library is kept in memory only:', e)
    }
    this.changed()
  }

  /** Yours, newest first, then the featured ones. */
  get items(): LibraryItem[] {
    return [...this.own, ...this.featuredItems]
  }

  /** Whether you have patterns of your own. */
  get hasOwn(): boolean {
    return this.own.length > 0
  }

  get(id: string | null): LibraryItem | undefined {
    return id === null ? undefined : this.items.find((i) => i.id === id)
  }

  /** Follow changes; returns the unsubscribe function. */
  listen(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private changed() {
    for (const fn of this.listeners) fn()
  }

  private write(item: LibraryItem) {
    this.db?.transaction(STORE, 'readwrite').objectStore(STORE).put(item)
  }

  /** A name not taken: `base`, else `base 2`, `base 3`, … */
  uniqueName(base: string): string {
    const taken = new Set(this.own.map((i) => i.name))
    if (!taken.has(base)) return base
    let n = 2
    while (taken.has(`${base} ${n}`)) n++
    return `${base} ${n}`
  }

  /** The first "Pattern n" name not taken. */
  nextName(): string {
    const taken = new Set(this.own.map((i) => i.name))
    let n = 1
    while (taken.has(`Pattern ${n}`)) n++
    return `Pattern ${n}`
  }

  add(state: PatternState, name = this.nextName()): LibraryItem {
    const now = Date.now()
    const item: LibraryItem = {
      id: crypto.randomUUID(),
      name: this.uniqueName(name),
      created: now,
      updated: now,
      state: copyState(state),
    }
    this.own.unshift(item)
    this.write(item)
    this.changed()
    return item
  }

  /** Keep a new state for your pattern `id` (it's put back if it was deleted, as by an undo). */
  update(id: string, state: PatternState, name?: string): LibraryItem {
    let item = this.own.find((i) => i.id === id)
    if (!item) {
      const now = Date.now()
      item = { id, name: this.uniqueName(name ?? this.nextName()), created: now, updated: now, state: copyState(state) }
      this.own.unshift(item)
    } else {
      item.state = copyState(state)
      item.updated = Date.now()
    }
    this.write(item)
    this.changed()
    return item
  }

  rename(id: string, name: string): void {
    const item = this.own.find((i) => i.id === id)
    const trimmed = name.trim()
    if (!item || !trimmed || trimmed === item.name) return
    item.name = this.uniqueName(trimmed)
    item.updated = Date.now()
    this.write(item)
    this.changed()
  }

  /** A copy of any pattern (a featured one included) as yours, the newest. */
  duplicate(id: string): LibraryItem | undefined {
    const from = this.get(id)
    if (!from) return undefined
    return this.add(from.state, from.featured ? from.name : `${from.name} copy`)
  }

  remove(id: string): void {
    const at = this.own.findIndex((i) => i.id === id)
    if (at < 0) return
    this.own.splice(at, 1)
    this.db?.transaction(STORE, 'readwrite').objectStore(STORE).delete(id)
    this.changed()
  }
}
