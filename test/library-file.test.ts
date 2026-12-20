// Run: yarn test
import assert from 'node:assert/strict'
import { Library } from '../src/library.ts'
import { importLibrary, libraryFileName, libraryToJson } from '../src/library-file.ts'
import type { PatternState } from '../src/pattern.ts'

/** A pattern with one stitch in color 1 at `at`. */
const pattern = (at: number, width = 20, height = 10): PatternState => {
  const cells = new Uint8Array(width * height)
  cells[at] = 1
  return { width, height, aspect: 1.5, cells, threads: ['#f2ead8', '#3a2a24', '#c04030', '#3070b0'], colors: 2 }
}

/** A library in memory (no IndexedDB in node: load() says so and goes on). */
const memoryLibrary = async () => {
  const error = console.error
  console.error = () => {}
  const library = new Library()
  await library.load()
  console.error = error
  return library
}

async function testRoundTrip() {
  const from = await memoryLibrary()
  const a = from.add(pattern(1), 'Heart')
  const b = from.add(pattern(2), 'Star')
  a.created = 1000
  b.created = 2000
  const json = await libraryToJson(from.items)

  // into an empty library: everything, with its names and dates, newest first
  const to = await memoryLibrary()
  const { added, skipped } = await importLibrary(to, json)
  assert.equal(added.length, 2)
  assert.equal(skipped, 0)
  assert.deepEqual(
    to.items.map((i) => [i.name, i.created]),
    [
      ['Star', 2000],
      ['Heart', 1000],
    ],
  )
  assert.deepEqual([...to.items[1].state.cells], [...pattern(1).cells])

  // again: nothing new
  assert.deepEqual(await importLibrary(to, json), { added: [], skipped: 2 })

  // a pattern already there is skipped; a new one with a taken name gets a number
  const other = await memoryLibrary()
  other.add(pattern(1), 'Mine')
  other.add(pattern(3), 'Star')
  const r = await importLibrary(other, json)
  assert.equal(r.skipped, 1, 'Heart is there already, as Mine')
  assert.deepEqual(
    r.added.map((i) => i.name),
    ['Star 2'],
  )
}

async function testBadFiles() {
  const library = await memoryLibrary()
  await assert.rejects(importLibrary(library, 'not json'), /not a pixinit library file/)
  await assert.rejects(importLibrary(library, '{"patterns":[]}'), /not a pixinit library file/)
  await assert.rejects(
    importLibrary(library, '{"format":"pixinit-library","version":99,"patterns":[]}'),
    /newer pixinit/,
  )
  // a broken pattern: nothing is added, not even the good ones before it
  const good = await libraryToJson([{ id: 'x', name: 'Good', created: 1, updated: 1, state: pattern(4) }])
  const file = JSON.parse(good)
  file.patterns.push({ name: 'Bad', pattern: 'nonsense' })
  await assert.rejects(importLibrary(library, JSON.stringify(file)), /pattern 2 can't be read/)
  assert.equal(library.items.length, 0)
}

function testFileName() {
  assert.equal(libraryFileName(new Date(2026, 0, 5)), 'pixinit-library-2026-01-05.json')
}

await testRoundTrip()
await testBadFiles()
testFileName()
console.log('ok library-file')
