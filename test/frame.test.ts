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

test('a crop on the stitch grid keeps the same stitches as the whole screen', () => {
  // a random screen, as 240 x 144 (a stitch 2/3 of a pixel wide) and as 120 x 72 (4/3 x 2)
  let seed = 7
  const shades = Uint8Array.from({ length: 160 * 144 }, () => {
    seed = (seed * 16807) % 2147483647
    return seed % 4
  })
  for (const [across, down] of [
    [240, 144],
    [120, 72],
  ]) {
    const gx = 160 / across
    const gy = 144 / down
    const whole = sampleFrame(shades, 160, { x: 0, y: 0, w: 160, h: 144 }, across, down)
    // stitches 7..90 across, 5..60 down
    const [x0, x1, y0, y1] = [7, 90, 5, 60]
    const crop = { x: x0 * gx, y: y0 * gy, w: (x1 - x0) * gx, h: (y1 - y0) * gy }
    const part = sampleFrame(shades, 160, crop, x1 - x0, y1 - y0)
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++)
        assert.equal(part[(y - y0) * (x1 - x0) + (x - x0)], whole[y * across + x], `${across}: ${x}, ${y}`)
  }
})
