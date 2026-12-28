// What's inside a zip: its list is at the end, so only that is read, and then each file when asked for.
// Plain and deflated files (nearly every zip); not encrypted ones, nor those over 4 GB.

export interface ZipFile {
  /** With its folders, as the zip has it. */
  name: string
  size: number
  read(): Promise<ArrayBuffer>
}

const END = 0x06054b50
const LISTED = 0x02014b50
const LOCAL = 0x04034b50
/** The end's record, and the longest comment that may follow it. */
const END_BYTES = 22
const COMMENT_BYTES = 0xffff

const view = async (zip: Blob, from: number, to: number) => new DataView(await zip.slice(from, to).arrayBuffer())

/** Inflate to exactly `size` bytes: one that goes over is dropped there, however large it would get. */
const inflate = async (data: Blob, size: number) => {
  const out = new Uint8Array(size)
  const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  let at = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (at + value.length > size) {
      reader.cancel().catch(() => {})
      throw new Error('The zip is damaged')
    }
    out.set(value, at)
    at += value.length
  }
  if (at !== size) throw new Error('The zip is damaged')
  return out.buffer
}

/** The files in a zip; it fails if it isn't one that can be read. */
export async function filesInZip(zip: Blob): Promise<ZipFile[]> {
  const tailAt = Math.max(0, zip.size - END_BYTES - COMMENT_BYTES)
  const tail = await view(zip, tailAt, zip.size)
  let end = tail.byteLength - END_BYTES
  while (end >= 0 && tail.getUint32(end, true) !== END) end--
  if (end < 0) throw new Error('That is not a zip')
  const count = tail.getUint16(end + 10, true)
  const listSize = tail.getUint32(end + 12, true)
  const listAt = tail.getUint32(end + 16, true)
  if (listAt + listSize > tailAt + end) throw new Error('That zip cannot be read')

  const list = await view(zip, listAt, listAt + listSize)
  const files: ZipFile[] = []
  for (let i = 0, at = 0; i < count; i++) {
    if (list.getUint32(at, true) !== LISTED) throw new Error('The zip is damaged')
    const encrypted = (list.getUint16(at + 8, true) & 1) !== 0
    const method = list.getUint16(at + 10, true)
    const packed = list.getUint32(at + 20, true)
    const size = list.getUint32(at + 24, true)
    const nameLength = list.getUint16(at + 28, true)
    const localAt = list.getUint32(at + 42, true)
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameLength))
    at += 46 + nameLength + list.getUint16(at + 30, true) + list.getUint16(at + 32, true)
    // a folder
    if (name.endsWith('/')) continue
    const read = async () => {
      if (encrypted || (method !== 0 && method !== 8)) throw new Error('That file cannot be unpacked')
      const local = await view(zip, localAt, localAt + 30)
      if (local.getUint32(0, true) !== LOCAL) throw new Error('The zip is damaged')
      const from = localAt + 30 + local.getUint16(26, true) + local.getUint16(28, true)
      const data = zip.slice(from, from + packed)
      return method === 0 ? data.arrayBuffer() : inflate(data, size)
    }
    files.push({ name, size, read })
  }
  return files
}
