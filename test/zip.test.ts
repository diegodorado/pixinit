import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { gamesAmong } from '../src/gb-files.ts'
import { filesInZip } from '../src/zip.ts'

type Entry = { name: string; data: Uint8Array; stored?: boolean; flags?: number; size?: number }

/** A zip, by the format's own layout. */
const zipOf = (entries: Entry[], comment = '') => {
  const parts: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const { name, data, stored, flags = 0, size = data.length } of entries) {
    const packed = stored ? Buffer.from(data) : deflateRawSync(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(Buffer.byteLength(name), 26)
    // an extra field here only, as macOS writes them: its length isn't the list's
    local.writeUInt16LE(4, 28)
    const l = Buffer.alloc(46)
    l.writeUInt32LE(0x02014b50, 0)
    l.writeUInt16LE(flags, 8)
    l.writeUInt16LE(stored ? 0 : 8, 10)
    l.writeUInt32LE(packed.length, 20)
    l.writeUInt32LE(size, 24)
    l.writeUInt16LE(Buffer.byteLength(name), 28)
    l.writeUInt32LE(at, 42)
    list.push(l, Buffer.from(name))
    const all = [local, Buffer.from(name), Buffer.alloc(4), packed]
    parts.push(...all)
    at += all.reduce((n, b) => n + b.length, 0)
  }
  const listed = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(listed.length, 12)
  end.writeUInt32LE(at, 16)
  end.writeUInt16LE(comment.length, 20)
  return new Uint8Array(Buffer.concat([...parts, listed, end, Buffer.from(comment)]))
}

const rom = (k: number) => Uint8Array.from({ length: 5000 }, (_, i) => (i * k) % 251)
const read = async (f: { read(): Promise<ArrayBuffer> }) => new Uint8Array(await f.read())

test('the files of a zip, deflated and stored, with a comment after', async () => {
  const zip = zipOf(
    [
      { name: 'a.gb', data: rom(1) },
      { name: 'dir/', data: new Uint8Array(0), stored: true },
      { name: 'dir/é.gbc', data: rom(2), stored: true },
    ],
    'made by hand',
  )
  const files = await filesInZip(new Blob([zip]))
  assert.deepEqual(
    files.map((f) => [f.name, f.size]),
    [
      ['a.gb', 5000],
      ['dir/é.gbc', 5000],
    ],
  )
  assert.deepEqual(await read(files[0]), rom(1))
  assert.deepEqual(await read(files[1]), rom(2))
})

test('one larger than it says, or encrypted, is refused', async () => {
  const zip = zipOf([
    { name: 'a.gb', data: rom(1), size: 100 },
    { name: 'b.gb', data: rom(1), flags: 1 },
  ])
  for (const f of await filesInZip(new Blob([zip]))) await assert.rejects(f.read())
})

test('games among files and zips, by their names without folders; a zip that is not one is counted', async () => {
  const zip = zipOf([
    { name: 'set/One (World).gb', data: rom(1) },
    { name: '__MACOSX/set/._One (World).gb', data: rom(3) },
    { name: 'readme.txt', data: rom(4) },
  ])
  const { games, badZips } = await gamesAmong([
    new File([rom(5)], 'Two.gb'),
    new File([zip], 'set.ZIP'),
    new File([rom(6)], 'broken.zip'),
  ])
  assert.deepEqual(
    games.map((g) => g.name),
    ['Two.gb', 'One (World).gb'],
  )
  assert.deepEqual(await read(games[1]), rom(1))
  assert.equal(badZips, 1)
})
