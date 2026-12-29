import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Binjgb } from '../src/gb-core.ts'
import { makeCover, pickCover } from '../src/gb-cover.ts'

const SIZE = 160 * 144
/** A screen unlike the others: `k` sets which of its pixels are inked. */
const screen = (k: number) =>
  Uint8Array.from({ length: SIZE }, (_, i) => ((i * 7 + k * 13) % (k + 3) === 0 ? 3 : k % 3))
const [notice, logo, title, demo] = [1, 2, 3, 4].map(screen)
const show = (...parts: [Uint8Array, number][]) => parts.flatMap(([f, sec]) => Array<Uint8Array>(sec * 5).fill(f))

test('the title, not the notices and logos before it', () => {
  assert.equal(pickCover(show([notice, 5], [logo, 4], [title, 51])), title)
})

test('the title, not the longer demo after it', () => {
  assert.equal(pickCover(show([notice, 4], [title, 14], [demo, 25], [title, 5])), title)
  assert.equal(pickCover(show([notice, 5], [title, 8], [demo, 40])), title)
})

test('blank screens never; all blank, no cover', () => {
  const blank = new Uint8Array(SIZE)
  assert.equal(pickCover(show([blank, 40], [title, 3])), title)
  assert.equal(pickCover(show([blank, 10])), null)
})

test('a text that blinks: as it mostly is', () => {
  const off = title.slice()
  off.fill(0, 0, 800)
  assert.equal(pickCover(show([title, 2], [off, 1], [title, 2], [off, 1], [title, 6])), title)
})

test('real games: two logos and an intro before the title; a file that is no game', async () => {
  const dir = new URL('../public/gb/', import.meta.url)
  const start = new Function(`${readFileSync(new URL('binjgb.js', dir), 'utf8')};return Binjgb`)()
  const log = console.log
  console.log = () => {}
  try {
    const m: Binjgb = await start({
      instantiateWasm: (imports: WebAssembly.Imports, ok: (i: WebAssembly.Instance) => void) => {
        WebAssembly.instantiate(readFileSync(new URL('binjgb.wasm', dir)), imports).then((r) => ok(r.instance))
      },
    })
    const rom = new Uint8Array(readFileSync(new URL('games/tobutobugirldeluxe/game.gb', dir))).buffer
    const cover = makeCover(m, rom)!
    // its title: gray sky above, and PRESS START on white below
    const shade = (x: number, y: number) => cover[y * 160 + x]
    assert.equal(shade(4, 4), 2)
    assert.equal(shade(4, 140), 0)
    makeCover(m, new Uint8Array(40000).fill(0xd3).buffer)
  } finally {
    console.log = log
  }
})
