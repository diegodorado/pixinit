// The Game Boy games among files chosen or dropped, folders, zips and all: by their name (.gb, .gbc).
import { filesInZip } from './zip.ts'

/** The largest a cartridge gets, with room to spare: a file over it isn't one. */
const MAX_BYTES = 16 * 1024 * 1024

export const isGame = (f: { name: string; size: number }) =>
  // macOS leaves a "._Game.gb" beside each file on some disks
  /\.gbc?$/i.test(f.name) && !f.name.startsWith('.') && f.size > 0 && f.size <= MAX_BYTES

/** For the Game Boy Color only, by its header: on the original, which every game runs as here, it would only say so. */
export const isColorOnly = (rom: ArrayBuffer) => rom.byteLength > 0x143 && new Uint8Array(rom)[0x143] === 0xc0

/** A file's name without its extension. */
export const bareName = (name: string) => name.replace(/\.[^.]*$/, '')

export interface GameFile {
  name: string
  read(): Promise<ArrayBuffer>
}

export const isZip = (f: { name: string }) => /\.zip$/i.test(f.name) && !f.name.startsWith('.')

/** The games among files, and in the zips among them (not in zips inside those); how many zips couldn't be read. */
export async function gamesAmong(files: File[]): Promise<{ games: GameFile[]; badZips: number }> {
  const games: GameFile[] = []
  let badZips = 0
  for (const f of files) {
    if (isGame(f)) games.push({ name: f.name, read: () => f.arrayBuffer() })
    if (!isZip(f)) continue
    try {
      for (const { name: path, size, read } of await filesInZip(f)) {
        const name = path.slice(path.lastIndexOf('/') + 1)
        if (isGame({ name, size })) games.push({ name, read })
      }
    } catch {
      badZips++
    }
  }
  return { games, badZips }
}

const filesIn = async (entry: FileSystemEntry): Promise<File[]> => {
  if (entry.isFile) {
    return new Promise((resolve) =>
      (entry as FileSystemFileEntry).file(
        (f) => resolve([f]),
        () => resolve([]),
      ),
    )
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  const files: File[] = []
  // a folder is read some at a time, until there's no more
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])))
    if (!some.length) return files
    for (const e of some) files.push(...(await filesIn(e)))
  }
}

/** What was dropped: its files, those inside folders too, and whether there was a folder. */
export async function droppedFiles(data: DataTransfer): Promise<{ files: File[]; folder: boolean }> {
  // asked for at once: they're gone after the drop
  const entries = [...data.items].map((i) => i.webkitGetAsEntry()).filter((e): e is FileSystemEntry => e !== null)
  const plain = [...data.files]
  const folder = entries.some((e) => e.isDirectory)
  if (!folder) return { files: plain, folder }
  return { files: (await Promise.all(entries.map(filesIn))).flat(), folder }
}
