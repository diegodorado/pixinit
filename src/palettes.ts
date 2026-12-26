// Palettes: what a picture, or a Game Boy game, is knitted in instead of its own colors. They go on
// by lightness (the lightest color of the picture in the lightest yarn, and so on), so a palette is
// made for a number of colors, listed lightest first, with clear steps of lightness between them.
//
// Three kinds: named ones, picked by hand; harmonies, made from a picture's main color; and sets of
// your own yarns that go well together, found by trying the combinations of your catalog.
import { hexToOklab, hexToOklch, type Oklab, oklabDistance, oklabToRgb, rgbToOklab } from './color.ts'
import { DEFAULT_CATALOG, oklabToHex, pickThread, SLOTS, threadsForColors } from './pattern.ts'

export interface Palette {
  id: string
  name: string
  /** `#rrggbb`, all different, lightest first. */
  colors: string[]
}

/** Palettes under a title, as a menu shows them. */
export interface PaletteGroup {
  title: string
  items: Palette[]
}

export const byLightness = (colors: string[]) =>
  colors
    .map((c) => ({ c, L: hexToOklab(c).L }))
    .sort((p, q) => q.L - p.L)
    .map((x) => x.c)

// ---- picked by hand: each with its 2, 3 and 4 color versions ----

/** Id, name, and the colors for 2, 3 and 4. */
const NAMED: [id: string, name: string, two: string, three: string, four: string][] = [
  ['cga', 'Magenta & cyan', '55ffff aa00aa', '55ffff ff55ff 000000', 'ffffff 55ffff ff55ff 000000'],
  ['grays', 'Grays', 'ffffff 222222', 'ffffff 888888 000000', 'ffffff aaaaaa 555555 000000'],
  ['sepia', 'Sepia', 'f3e6cf 5a3a22', 'f3e6cf b98a5a 3f2617', 'f7ecd8 d3ab7a 8a5a34 2e1a10'],
  ['denim', 'Denim', 'e8eef4 27466d', 'e8eef4 6f97c0 1f355a', 'f2f0e8 9dbbd6 47709f 17294a'],
  ['nordic', 'Nordic', 'f4efe6 b3202c', 'f4efe6 c8323a 1f2a44', 'f4efe6 9fb4c4 c02a35 1c2540'],
  ['forest', 'Forest', 'eae6cf 24513a', 'eae6cf 7fa05a 1f4030', 'f0ead2 a9bf6e 4f7f4a 1b3527'],
  ['sunset', 'Sunset', 'ffd9a0 7a2a5a', 'ffd9a0 f0705a 4a1f58', 'ffe3ac ff9d5c c8405f 3a1a50'],
  ['ocean', 'Ocean', 'd8f3ee 0f4c6b', 'd8f3ee 3fa7b0 113a5c', 'e4f6ef 7fcfc8 2a86a3 0f2c4d'],
  ['berry', 'Berry', 'fbdde6 7a1746', 'fbdde6 d9628f 541036', 'fdeaf0 f2a0b9 b83a72 400c2e'],
  // the original Game Boy's screen
  ['dmg', 'Game Boy green', '9bbc0f 0f380f', '9bbc0f 306230 0f380f', '9bbc0f 8bac0f 306230 0f380f'],
  // monochrome monitors
  ['amber', 'Amber', 'ffc94a 1f1300', 'ffc94a a86a08 1f1300', 'ffc94a d18f0e 7a4a00 1f1300'],
  ['phosphor', 'Green phosphor', '8cff8c 031a03', '8cff8c 1f9a1f 031a03', '8cff8c 33cc33 0f6b0f 031a03'],
  // the Game Boy Color's, for original games (its boot ROM's: A + Down, Up, Down)
  ['gbc-red', 'Red & yellow', 'ffff00 c00000', 'ffff00 ff0000 000000', 'ffffff ffff00 ff0000 000000'],
  ['gbc-brown', 'Brown', 'ffad63 501800', 'ffffff ffad63 843100', 'ffffff ffad63 843100 000000'],
  ['gbc-pastel', 'Pastel', 'ffffa5 6a6ae0', 'ffffa5 ff9494 5a5ad0', 'ffffa5 ff9494 9494ff 000000'],
]

/** The named palettes, in their version for `n` colors. */
export const namedPalettes = (n: number): Palette[] =>
  NAMED.map(([id, name, ...versions]) => ({ id, name, colors: versions[n - 2].split(' ').map((c) => `#${c}`) }))

// ---- harmonies: hues a set angle apart from the picture's main one, on steps of lightness ----

/** Lightness of each color, lightest first, by how many there are. */
const STEPS: Record<number, number[]> = { 2: [0.92, 0.38], 3: [0.93, 0.66, 0.3], 4: [0.94, 0.77, 0.53, 0.27] }

/** How colorful a lightness is allowed to be (times the color's own): the ends are nearly neutral. */
const chromaAt = (L: number) => (L > 0.9 ? 0.35 : L < 0.35 ? 0.55 : 1)

/** Each harmony's hues, in degrees from the main one, lightest color first, by number of colors. */
const HARMONIES: [id: string, name: string, angles: Record<number, number[]>][] = [
  ['tones', 'Tones', { 2: [0, 0], 3: [0, 0, 0], 4: [0, 0, 0, 0] }],
  ['neighbors', 'Neighbors', { 2: [35, -20], 3: [45, 0, -40], 4: [50, 25, -10, -45] }],
  ['opposites', 'Opposites', { 2: [180, 0], 3: [0, 180, 0], 4: [0, 180, 0, 0] }],
  ['triad', 'Triad', { 2: [120, 0], 3: [120, 240, 0], 4: [0, 120, 240, 0] }],
]

/** The color of a lightness, chroma and hue; with less chroma if a screen can't show it. */
const fromLch = (L: number, C: number, h: number): string => {
  const rad = (h * Math.PI) / 180
  for (let c = C; ; c *= 0.92) {
    const lab: Oklab = { L, a: c * Math.cos(rad), b: c * Math.sin(rad) }
    // out of the gamut, the channels are clamped and it comes back as another color
    if (c < 0.005 || oklabDistance(lab, rgbToOklab(...oklabToRgb(lab))) < 0.005) return oklabToHex(lab)
  }
}

/** Harmonies of `n` colors on the most colorful of the picture's. */
export const harmonies = (picture: string[], n: number): Palette[] => {
  const main = picture.map(hexToOklch).reduce((p, q) => (q.C > p.C ? q : p), { L: 0.5, C: 0, h: 60 })
  // a gray picture has no hue to start from: a warm one, faint
  const gray = main.C < 0.025
  const h = gray ? 60 : main.h
  const C = gray ? 0.05 : Math.min(0.17, Math.max(0.09, main.C))
  return HARMONIES.map(([id, name, angles]) => ({
    id: `harmony-${id}`,
    name,
    colors: STEPS[n].map((L, i) => fromLch(L, C * chromaAt(L), (h + angles[n][i] + 360) % 360)),
  }))
}

// ---- sets of your own yarns ----

/** The least step of lightness between two yarns of a set, and the step past which more is no better. */
const GAPS: Record<number, { least: number; ideal: number }> = {
  2: { least: 0.3, ideal: 0.6 },
  3: { least: 0.12, ideal: 0.3 },
  4: { least: 0.07, ideal: 0.2 },
}
/** Angles between hues that go together. */
const GOOD_ANGLES = [0, 30, 120, 180]
/** Below this chroma a color is a neutral: it goes with any. */
const NEUTRAL = 0.04
/** Most yarns tried together (91,390 sets of 4): of a larger catalog, the ones most unlike each other. */
const MAX_TRIED = 40
/** A set scoring less isn't offered. */
const LEAST_SCORE = 0.5

type Yarn = { hex: string; lab: Oklab; L: number; C: number; h: number }

/** 0..1: how well the hues go together (all neutral: fine, but nothing special). */
const hueScore = (set: Yarn[]) => {
  let sum = 0
  let pairs = 0
  for (let i = 0; i < set.length; i++)
    for (let j = i + 1; j < set.length; j++) {
      if (set[i].C < NEUTRAL || set[j].C < NEUTRAL) continue
      const d = Math.abs(set[i].h - set[j].h)
      const angle = Math.min(d, 360 - d)
      sum += 1 - Math.min(...GOOD_ANGLES.map((g) => Math.abs(angle - g))) / 45
      pairs++
    }
  if (pairs) return sum / pairs
  return set.some((y) => y.C >= NEUTRAL) ? 0.9 : 0.5
}

/** 0..1, or -1 if two of them are too close in lightness. `set`: lightest first. */
const setScore = (set: Yarn[]) => {
  const { least, ideal } = GAPS[set.length]
  let gap = 1
  for (let i = 1; i < set.length; i++) gap = Math.min(gap, set[i - 1].L - set[i].L)
  return gap < least ? -1 : 0.6 * Math.min(1, gap / ideal) + 0.4 * hueScore(set)
}

/** At most `n` yarns, each the farthest from the ones before it. */
const mostDifferent = (yarns: Yarn[], n: number) => {
  if (yarns.length <= n) return yarns
  const out = [yarns[0]]
  const far = yarns.map((y) => oklabDistance(y.lab, yarns[0].lab))
  while (out.length < n) {
    const next = yarns[far.indexOf(Math.max(...far))]
    out.push(next)
    yarns.forEach((y, i) => (far[i] = Math.min(far[i], oklabDistance(y.lab, next.lab))))
  }
  return out
}

const HUES: [upTo: number, name: string][] = [
  [8, 'pink'],
  [42, 'red'],
  [75, 'orange'],
  [115, 'yellow'],
  [162, 'green'],
  [215, 'teal'],
  [285, 'blue'],
  [318, 'purple'],
  [360, 'pink'],
]

/** A plain word for a color. */
export const colorName = (hex: string) => {
  const { L, C, h } = hexToOklch(hex)
  if (C < NEUTRAL) return L > 0.9 ? 'white' : L < 0.3 ? 'black' : 'gray'
  const name = HUES.find(([upTo]) => h <= upTo)![1]
  if (name === 'orange' && L < 0.6) return 'brown'
  // a pale red, or a dusty one
  return name === 'red' && (L > 0.75 || (L > 0.6 && C < 0.1)) ? 'pink' : name
}

/** A set's name: its two most colorful yarns. */
const setName = (set: Yarn[]) => {
  const colorful = [...set].sort((p, q) => q.C - p.C).map((y) => colorName(y.hex))
  const [one, two] = [...new Set(colorful)]
  const name = two ? `${one} & ${two}` : one
  return name[0].toUpperCase() + name.slice(1)
}

/** The start of a catalog set's id; the rest is its family's yarns. */
const SET = 'set:'

/** Sets of 2, 3 and 4 yarns (by number), each with the ones before it in it: one palette, at every size. */
type Family = Yarn[][]

/** The families found for the catalog last asked about. */
let found: { catalog: string; families: Family[] } = { catalog: '', families: [] }

/**
 * Up to 10 sets of `n` yarns of the catalog that go well together, best first, unlike each other.
 * The same ones for 2, 3 and 4 colors, as with the named palettes.
 */
export const catalogSets = (catalog: string[], n: number): Palette[] => {
  const key = catalog.join()
  if (found.catalog !== key) found = { catalog: key, families: findFamilies(catalog, 10) }
  const names = new Map<string, number>()
  return found.families
    .filter((sets) => sets[n])
    .map((sets) => {
      // named by its 2 yarns, which are in all of its sets
      const name = setName(sets[2])
      const times = (names.get(name) ?? 0) + 1
      names.set(name, times)
      return {
        id: SET + sets[sets.length - 1].map((y) => y.hex).join(''),
        name: times > 1 ? `${name} ${times}` : name,
        colors: sets[n].map((y) => y.hex),
      }
    })
}

const without = (set: Yarn[], yarn: Yarn) => set.filter((y) => y !== yarn)

/**
 * The best family ending in `set`, and the sum of its sets' scores; null if there's none good enough.
 * Its most colorful yarn stays to the end: it's what makes them look alike.
 */
const familyOf = (set: Yarn[], main: Yarn): { sets: Family; sum: number } | null => {
  const score = setScore(set)
  if (score < LEAST_SCORE) return null
  if (set.length === 2) return { sets: [[], [], set], sum: score }
  let best: { sets: Family; sum: number } | null = null
  for (const y of set) {
    const smaller = y === main ? null : familyOf(without(set, y), main)
    if (smaller && (!best || smaller.sum > best.sum)) best = smaller
  }
  return best && { sets: [...best.sets, set], sum: best.sum + score }
}

const findFamilies = (catalog: string[], count: number): Family[] => {
  const yarns = mostDifferent(
    catalog.map((hex) => ({ hex, lab: hexToOklab(hex), ...hexToOklch(hex) })),
    MAX_TRIED,
  ).sort((p, q) => q.L - p.L)

  /** The families up to sets of `size`, best first. */
  const upTo = (size: number) => {
    const all: { sets: Family; score: number }[] = []
    const tryFrom = (from: number, set: Yarn[]) => {
      if (set.length === size) {
        const family = familyOf(
          set,
          set.reduce((p, q) => (q.C > p.C ? q : p)),
        )
        if (family) all.push({ sets: family.sets, score: family.sum / (size - 1) })
        return
      }
      for (let i = from; i < yarns.length; i++) {
        // too close to the one before: no set with both is offered
        if (set.length && set[set.length - 1].L - yarns[i].L < GAPS[size].least) continue
        tryFrom(i + 1, [...set, yarns[i]])
      }
    }
    tryFrom(0, [])
    return all.sort((p, q) => q.score - p.score)
  }
  // a catalog with no good set of 4 may have one of 3, or 2
  let size = 4
  let all = upTo(size)
  while (!all.length && size > 2) all = upTo(--size)

  // best first, but one like those already picked gives way to one that isn't; never the same set twice
  const same = (p: Yarn[], q: Yarn[]) => p.every((y, i) => y === q[i])
  const picked: Family[] = []
  while (picked.length < count) {
    let best: Family | null = null
    let bestScore = 0
    for (const { sets, score } of all) {
      if (score <= bestScore) break
      if (picked.some((p) => p.some((set, n) => n >= 2 && same(set, sets[n])))) continue
      const shared = picked.map((p) => p[size].filter((y) => sets[size].includes(y)).length)
      const used = shared.reduce((a, b) => a + b, 0)
      const s = score - (0.3 * Math.max(0, ...shared)) / size - (0.1 * used) / size
      if (s > bestScore) [best, bestScore] = [sets, s]
    }
    if (!best) break
    picked.push(best)
  }
  return picked
}

/**
 * The palette with an id, in the groups offered. A set of yarns not offered now (the
 * catalog changed): the best set. Anything else unknown: the first palette.
 */
export const findPalette = (groups: PaletteGroup[], id: string | null): Palette => {
  const all = groups.flatMap((g) => g.items)
  return (
    all.find((p) => p.id === id) ?? (id?.startsWith(SET) ? all.find((p) => p.id.startsWith(SET)) : undefined) ?? all[0]
  )
}

// ---- a picture in a palette ----

/** The picture's colors as they are. */
export const PICTURE = 'picture'
/** The nearest yarn of the catalog to each. */
export const CLOSEST = 'catalog'

/** The first `n` of a picture's colors by slot, null where it has none. */
type SlotColors = (string | null)[]

const present = (colors: SlotColors) => colors.filter((c): c is string => c !== null)

/** A yarn per slot: those given, all different, and spares for the slots without one. */
const withSpares = (yarns: SlotColors, catalog: string[]): string[] => {
  const free = [...catalog, ...DEFAULT_CATALOG].filter((t, i, a) => a.indexOf(t) === i && !yarns.includes(t))
  return Array.from({ length: SLOTS }, (_, slot) => yarns[slot] ?? free.shift()!)
}

/**
 * A palette on a picture's slots, by lightness: the lightest color gets the palette's lightest, the
 * darkest its darkest. Slot 0 without a color is what's transparent: it counts as the lightest.
 */
const onSlots = (picture: SlotColors, palette: string[]): SlotColors => {
  const slots = picture
    .map((c, slot) => ({ slot, L: c ? hexToOklab(c).L : slot === 0 ? 2 : -1 }))
    .filter((s) => s.L >= 0)
    .sort((p, q) => q.L - p.L)
  const out: SlotColors = picture.map(() => null)
  const left = [...palette]
  // fewer colors than the palette: spread over it, from end to end
  const step = slots.length > 1 ? (palette.length - 1) / (slots.length - 1) : 0
  slots.forEach(({ slot }, i) => {
    const c = palette[Math.round(i * step)]
    out[slot] = c
    left.splice(left.indexOf(c), 1)
  })
  return out.map((c) => c ?? left.shift() ?? null)
}

/** The palettes for any picture or pattern: your catalog's yarns, and the named ones. */
const sharedPalettes = (picture: SlotColors, catalog: string[]): PaletteGroup[] => {
  const n = picture.length
  const closest = threadsForColors(
    picture.map((c) => (c ? hexToOklab(c) : null)),
    catalog,
  ).slice(0, n)
  return [
    {
      title: 'Your catalog',
      items: [{ id: CLOSEST, name: 'Closest match', colors: byLightness(closest) }, ...catalogSets(catalog, n)],
    },
    { title: 'Palettes', items: namedPalettes(n) },
  ]
}

/** The palettes a picture can be knitted in: its own colors (and harmonies of them), and the shared ones. */
export const picturePalettes = (picture: SlotColors, catalog: string[]): PaletteGroup[] => [
  {
    title: 'This picture',
    items: [
      { id: PICTURE, name: 'Picture yarns', colors: byLightness(present(picture)) },
      ...harmonies(present(picture), picture.length),
    ],
  },
  ...sharedPalettes(picture, catalog),
]

/** The palettes a pattern can be shown in: its own yarns, and the shared ones. */
export const patternPalettes = (own: string[], catalog: string[]): PaletteGroup[] => [
  { title: 'This pattern', items: [{ id: PICTURE, name: 'From pattern', colors: byLightness(own) }] },
  ...sharedPalettes(own, catalog),
]

/** The yarn of every slot (the pattern's threads) for a picture in a palette. */
export const pictureThreads = (picture: SlotColors, palette: Palette, catalog: string[]): string[] => {
  const n = picture.length
  if (palette.id === CLOSEST)
    return threadsForColors(
      picture.map((c) => (c ? hexToOklab(c) : null)),
      catalog,
    )
  if (palette.id !== PICTURE) return withSpares(onSlots(picture, palette.colors), catalog)
  // its own colors; two the same (they can be, rounded) would swap, so all stay different
  let out = withSpares(
    picture.map(() => null),
    catalog,
  )
  picture.forEach((c, slot) => {
    if (c && slot < n) out = pickThread(out, slot, c)
  })
  return out
}
