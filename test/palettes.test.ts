// The palettes: named, harmonies, sets of the catalog's yarns; and how they go on a picture.
// Run: yarn test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hexToOklch } from '../src/color.ts'
import {
  byLightness,
  catalogSets,
  CLOSEST,
  findPalette,
  harmonies,
  namedPalettes,
  type Palette,
  patternPalettes,
  PICTURE,
  picturePalettes,
  pictureThreads,
} from '../src/palettes.ts'
import { DEFAULT_CATALOG, normalizeColor } from '../src/pattern.ts'

const COUNTS = [2, 3, 4]
/** The least step of lightness that still reads, by number of colors. */
const STEP: Record<number, number> = { 2: 0.3, 3: 0.12, 4: 0.07 }

const check = (p: Palette, n: number, step: number) => {
  assert.equal(p.colors.length, n, p.name)
  assert.equal(new Set(p.colors).size, n, p.name)
  for (const c of p.colors) assert.equal(normalizeColor(c), c, `${p.name} ${c}`)
  const L = p.colors.map((c) => hexToOklch(c).L)
  for (let i = 1; i < n; i++)
    assert.ok(L[i - 1] - L[i] >= step, `${p.name} (${n}): ${p.colors[i - 1]} ${p.colors[i]} ${L[i - 1] - L[i]}`)
}

test('named palettes: the same ones for 2, 3 and 4 colors, in clear steps, lightest first', () => {
  // the Game Boys' own are as they were, close or not
  for (const n of COUNTS)
    for (const p of namedPalettes(n)) check(p, n, /^(dmg|gbc)/.test(p.id) && n > 2 ? 0.01 : STEP[n])
  const ids = COUNTS.map((n) => namedPalettes(n).map((p) => p.id))
  assert.deepEqual(ids[0], ids[2])
  assert.equal(new Set(ids[0]).size, ids[0].length)
})

test('harmonies: in clear steps, whatever the picture', () => {
  for (const picture of [['#ff0000', '#111111'], ['#2040ff'], ['#808080', '#ffffff'], [], ['#ffff00', '#38ee88']])
    for (const n of COUNTS) for (const p of harmonies(picture, n)) check(p, n, STEP[n])
})

test('catalog sets: only its yarns, in clear steps, the same every time', () => {
  for (const n of COUNTS) {
    const sets = catalogSets(DEFAULT_CATALOG, n)
    assert.ok(sets.length >= 5, `${sets.length} of ${n} colors`)
    for (const p of sets) {
      check(p, n, STEP[n])
      assert.ok(p.colors.every((c) => DEFAULT_CATALOG.includes(c)))
    }
    for (const key of ['id', 'name', 'colors'] as const)
      assert.equal(new Set(sets.map((p) => String(p[key]))).size, sets.length, `${key}, ${n} colors`)
    catalogSets(['#ffffff', '#000000'], 2)
    assert.deepEqual(catalogSets(DEFAULT_CATALOG, n), sets)
  }
})

test('catalog sets: the same ones for 2, 3 and 4 colors, each with the smaller one in it', () => {
  const [two, three, four] = COUNTS.map((n) => catalogSets(DEFAULT_CATALOG, n))
  for (const bigger of [three, four]) {
    assert.deepEqual(
      bigger.map((p) => [p.id, p.name]),
      two.map((p) => [p.id, p.name]),
    )
  }
  two.forEach((p, i) => {
    assert.ok(p.colors.every((c) => three[i].colors.includes(c)))
    assert.ok(three[i].colors.every((c) => four[i].colors.includes(c)))
    // what gives it its character is in all of them
    const main = four[i].colors.reduce((a, b) => (hexToOklch(b).C > hexToOklch(a).C ? b : a))
    assert.ok(p.colors.includes(main), p.name)
  })
})

test('catalog sets: none of yarns too alike; of few yarns, the sets there are; a large catalog is quick', () => {
  assert.deepEqual(catalogSets(['#ffd0d0', '#ffd8d0', '#d0ffd8', '#d0d8ff'], 2), [])
  assert.deepEqual(catalogSets([], 2), [])
  assert.deepEqual(catalogSets(['#ffffff', '#000000'], 3), [])
  assert.deepEqual(catalogSets(['#ffffff', '#000000'], 2)[0].colors, ['#ffffff', '#000000'])
  const many = Array.from({ length: 200 }, (_, i) => `#${((i * 7919 * 1031) % 0xffffff).toString(16).padStart(6, '0')}`)
  const t = performance.now()
  assert.equal(catalogSets(many, 4).length, 10)
  assert.ok(performance.now() - t < 1500, `${performance.now() - t} ms`)
})

test('a palette goes on by lightness; its own colors and the closest yarns, by slot', () => {
  const picture = ['#444444', '#eeeeee', '#999999']
  const groups = picturePalettes(picture, DEFAULT_CATALOG)
  const three = (id: string) => pictureThreads(picture, findPalette(groups, id), DEFAULT_CATALOG).slice(0, 3)
  const [light, mid, dark] = namedPalettes(3).find((p) => p.id === 'sepia')!.colors
  assert.deepEqual(three('sepia'), [dark, light, mid])
  assert.deepEqual(three(PICTURE), picture)
  assert.ok(three(CLOSEST).every((c) => DEFAULT_CATALOG.includes(c)))
  for (const p of groups.flatMap((g) => g.items)) {
    const threads = pictureThreads(picture, p, DEFAULT_CATALOG)
    assert.equal(new Set(threads).size, 4, p.name)
    // what the menu shows is what it's knitted in
    assert.deepEqual(byLightness(threads.slice(0, 3)), p.colors, p.name)
  }
})

test('a picture with fewer colors takes the ends of the palette; the transparent is the lightest', () => {
  const [a, , , d] = namedPalettes(4).find((p) => p.id === 'denim')!.colors
  const denim = { id: 'denim', name: '', colors: namedPalettes(4).find((p) => p.id === 'denim')!.colors }
  const two = pictureThreads(['#000000', '#ffffff', null, null], denim, DEFAULT_CATALOG)
  assert.deepEqual(two.slice(0, 2), [d, a])
  assert.equal(new Set(two).size, 4)
  assert.equal(pictureThreads([null, '#ffffff', '#777777', '#000000'], denim, DEFAULT_CATALOG)[0], a)
})

test('a palette no longer offered: a set gives the best set, the rest the first', () => {
  const groups = picturePalettes(['#444444', '#eeeeee'], DEFAULT_CATALOG)
  assert.equal(findPalette(groups, 'nope').id, PICTURE)
  assert.equal(findPalette(groups, null).id, PICTURE)
  assert.equal(findPalette(groups, 'set:#123456#abcdef').id, catalogSets(DEFAULT_CATALOG, 2)[0].id)
})

test('a pattern: its own yarns first; a set picked with another number of colors is the same one', () => {
  const groups = patternPalettes(['#444444', '#eeeeee'], DEFAULT_CATALOG)
  assert.deepEqual(findPalette(groups, PICTURE).colors, ['#eeeeee', '#444444'])
  const four = catalogSets(DEFAULT_CATALOG, 4)[2]
  const two = findPalette(groups, four.id)
  assert.equal(two.id, four.id)
  assert.equal(two.colors.length, 2)
  assert.equal(findPalette(groups, 'denim').colors.length, 2)
})
