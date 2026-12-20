// The library as a file, to keep a copy or move it to another browser: JSON with every pattern,
// its name and dates, and the pattern as the share-link text (encodeState). Importing adds what
// isn't there yet; a pattern already in the library (the same stitches, yarns and ratio) is skipped.
import type { Library, LibraryItem } from './library.ts'
import { decodeState, encodeState } from './pattern.ts'

const FORMAT = 'pixinit-library'
const VERSION = 1

interface FileEntry {
  name: string
  created: number
  updated: number
  pattern: string
}

export async function libraryToJson(items: LibraryItem[]): Promise<string> {
  const patterns: FileEntry[] = await Promise.all(
    items.map(async (i) => ({
      name: i.name,
      created: i.created,
      updated: i.updated,
      pattern: await encodeState(i.state),
    })),
  )
  return `${JSON.stringify({ format: FORMAT, version: VERSION, exported: new Date().toISOString(), patterns }, null, 1)}\n`
}

/** `pixinit-library-2026-12-20.json` */
export const libraryFileName = (date = new Date()) =>
  `pixinit-library-${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}.json`

/** Add a library file's patterns; throws, adding nothing, if it isn't one (or a pattern in it is broken). */
export async function importLibrary(
  library: Library,
  text: string,
): Promise<{ added: LibraryItem[]; skipped: number }> {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('it is not a pixinit library file')
  }
  const file = data as { format?: unknown; version?: unknown; patterns?: unknown }
  if (file?.format !== FORMAT || !Array.isArray(file.patterns)) throw new Error('it is not a pixinit library file')
  if (typeof file.version !== 'number' || file.version > VERSION)
    throw new Error('it was made by a newer pixinit: reload the page and try again')

  // read all of it first: a broken pattern stops the import before anything is added
  const read = await Promise.all(
    (file.patterns as Partial<FileEntry>[]).map(async (p, n) => {
      if (typeof p?.pattern !== 'string') throw new Error(`pattern ${n + 1} is missing`)
      const state = await decodeState(p.pattern).catch((e: Error) => {
        throw new Error(`pattern ${n + 1} can't be read (${e.message})`)
      })
      const now = Date.now()
      const created = Number.isFinite(p.created) ? Number(p.created) : now
      return {
        name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Imported pattern',
        created,
        updated: Number.isFinite(p.updated) ? Number(p.updated) : created,
        state,
        text: await encodeState(state),
      }
    }),
  )

  const have = new Set(await Promise.all(library.items.map((i) => encodeState(i.state))))
  const added: LibraryItem[] = []
  let skipped = 0
  for (const p of read) {
    if (have.has(p.text)) skipped++
    else {
      have.add(p.text)
      added.push(library.keep(p))
    }
  }
  return { added, skipped }
}
