// The Game Boy palettes: 4 different colors each, lightest first (shade 0 to 3).
// Run: yarn test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hexToOklch } from '../src/color.ts'
import { PALETTES, paletteById, YOUR_YARNS } from '../src/gb-palettes.ts'
import { normalizeColor } from '../src/pattern.ts'

test('every palette: 4 different colors, lightest first', () => {
  for (const p of PALETTES) {
    if (!p.colors) continue
    assert.equal(new Set(p.colors).size, 4, p.name)
    for (const c of p.colors) assert.equal(normalizeColor(c), c, `${p.name} ${c}`)
    const L = p.colors.map((c) => hexToOklch(c).L)
    for (let i = 1; i < 4; i++) assert.ok(L[i] < L[i - 1], `${p.name}: ${p.colors[i]} darker than ${p.colors[i - 1]}`)
  }
})

test('an unknown palette is your yarns', () => {
  assert.equal(paletteById('nope').id, YOUR_YARNS)
  assert.equal(paletteById(null).id, YOUR_YARNS)
})
