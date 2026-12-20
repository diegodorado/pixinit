// A game frame as stitches: crop, size, keeping the shape.
// Run: yarn test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { losslessWidth, rowsFor, rowsPixelForPixel, sampleFrame } from '../src/frame.ts'

test('every pixel of the screen at 1.5: 240 x 144', () => {
  const crop = { x: 0, y: 0, w: 160, h: 144 }
  assert.equal(losslessWidth(160, 1.5), 240)
  assert.equal(rowsFor(crop, 240, 1.5), 144)
  // 200 needles: shrunk, same shape
  assert.equal(rowsFor(crop, 200, 1.5), 120)
})

test('2 pixels across become 3 stitches, rows stay rows', () => {
  // one row: 0 3
  const out = sampleFrame(Uint8Array.from([0, 3]), 2, { x: 0, y: 0, w: 2, h: 1 }, 3, 1)
  // the middle stitch is half of each: the darker
  assert.deepEqual([...out], [0, 3, 3])
})

test('a crop takes only its pixels', () => {
  // 4 x 2: rows 0 1 2 3 / 3 2 1 0
  const frame = Uint8Array.from([0, 1, 2, 3, 3, 2, 1, 0])
  assert.deepEqual([...sampleFrame(frame, 4, { x: 1, y: 0, w: 2, h: 2 }, 2, 2)], [1, 2, 2, 1])
})

test('shrinking keeps the shade covering most', () => {
  // 3 x 1: 0 0 3, halved to... 2 x 1 of 1.5 pixels each
  const out = sampleFrame(Uint8Array.from([0, 0, 3]), 3, { x: 0, y: 0, w: 3, h: 1 }, 2, 1)
  // second cell: half of pixel 1 (0), all of pixel 2 (3)
  assert.deepEqual([...out], [0, 3])
})

test("the Game Boy's own resolution: a stitch a pixel, a row a row", () => {
  const crop = { x: 0, y: 0, w: 160, h: 144 }
  assert.equal(rowsPixelForPixel(crop, 160), 144)
  // half: half the rows
  assert.equal(rowsPixelForPixel(crop, 80), 72)
  assert.equal(rowsPixelForPixel({ x: 10, y: 0, w: 40, h: 30 }, 40), 30)
})
