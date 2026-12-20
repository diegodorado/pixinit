// A memory image (one track) of several patterns, numbered 901, 902, … in order, built fresh for
// each load from the patterns chosen to send; and which of them is selected to knit.
import { inspectMemory } from './inspect.ts'
import { encodeRows, patternBytes, type Pattern } from './pattern.ts'
import { Track, trackSize, VARIATIONS, type Model } from './track.ts'

/** The first number the machine gives your own patterns. */
export const FIRST_NUMBER = 901
/** Patterns of yours a memory holds at most. */
export const MAX_PATTERNS = 98

export interface MemoryPattern extends Pattern {
  number: number
}

/** The patterns stored in a memory image, as they'd be rebuilt. */
export function patternsIn(model: Model, data: Uint8Array): MemoryPattern[] {
  const r = inspectMemory(model, data)
  if (r.problems.length) throw new Error(`Memory has problems: ${r.problems.join('; ')}`)
  return r.patterns.map((p) => {
    if (p.problems.length && !p.stitches.length) throw new Error(`Pattern ${p.number}: ${p.problems.join('; ')}`)
    return { width: p.width, height: p.height, stitches: p.stitches, memo: p.memo, number: p.number }
  })
}

/** An empty memory, as after the machine's memory clear (888), with no pattern selected. */
export const emptyMemory = (model: Model) => new Track(model).data

/**
 * A track holding `patterns` (in this order, with their numbers), from a clean working state.
 * The machine's own state in `base` (row counters and pointers into its pattern data) isn't kept:
 * the pointers would land where the old patterns were, and a KH-940 given such a memory clears
 * it. Only what was chosen survives: the selected pattern (if still there) and the variations.
 */
export function rebuild(
  model: Model,
  base: Uint8Array,
  patterns: MemoryPattern[],
  /** Old number to new, when patterns were renumbered (a number left out: that pattern is gone). */
  renumbered?: Map<number, number>,
): Track {
  if (base.length !== trackSize(model)) throw new Error(`Memory is ${base.length} bytes, not ${trackSize(model)}`)
  const t = new Track(model)
  for (const p of patterns) {
    // three BCD digits in the pattern table
    if (p.height > 999) throw new Error(`Pattern ${p.number}: ${p.height} rows, the machine takes 999`)
    t.addPattern(encodeRows(p, 0, p.height), p.height, p.width, p.number)
  }
  const old = new Track(model, base)
  const was = selectedNumber(model, base)
  const selected = was !== null && renumbered ? (renumbered.get(was) ?? null) : was
  if (selected !== null && patterns.some((p) => p.number === selected)) {
    select(t, selected)
    for (const v of VARIATIONS) t.setVariation(v, old.variation(v))
  }
  return t
}

/** Bytes a pattern needs in memory: its data and one more table entry. */
export const bytesNeeded = (p: Pattern) => patternBytes(p.height, p.width) + 7

/** Free bytes in a memory image, for patterns added to it: past the table. */
export function freeBytes(model: Model, data: Uint8Array = emptyMemory(model)): number {
  const t = new Track(model, data)
  return t.size - t.availableOffset() - (t.tableBytes() + 7)
}

/**
 * The memory a load sends: `patterns` numbered 901, 902, … in this order, the one at `knit`
 * selected to knit. Throws if they don't fit.
 */
export function memoryOf(model: Model, patterns: Pattern[], knit = 0): Track {
  if (patterns.length > MAX_PATTERNS) throw new Error(`The machine holds ${MAX_PATTERNS} patterns of yours at most`)
  const needed = patterns.reduce((n, p) => n + bytesNeeded(p), 0)
  const free = freeBytes(model)
  if (needed > free) throw new Error(`Doesn't fit: needs ${needed} bytes, the memory has ${free}`)
  const t = rebuild(
    model,
    emptyMemory(model),
    patterns.map((p, i) => ({ ...p, number: FIRST_NUMBER + i })),
  )
  return patterns.length ? select(t, FIRST_NUMBER + Math.min(Math.max(0, knit), patterns.length - 1)) : t
}

/**
 * Select a pattern to knit after loading: selector 2, centered, row 1; DOUBLE LENGTH on for a
 * multicolor pattern (memo cycling 3+ colors) and off otherwise, since it applies to whatever is selected.
 */
export function select(t: Track, number: number): Track {
  const p = inspectMemory(t.model, t.data).patterns.find((q) => q.number === number)
  if (!p) throw new Error(`No pattern ${number}`)
  t.setSelector(Math.floor(p.width / 2), number)
  t.setVariation('DOUBLE LENGTH', p.colors > 2)
  return t
}

export const selectPattern = (model: Model, base: Uint8Array, number: number) => select(new Track(model, base), number)

/** The pattern number selected in a memory image, if one of the stored ones. */
export function selectedNumber(model: Model, data: Uint8Array): number | null {
  const r = inspectMemory(model, data)
  const n = Number(r.selected?.pattern)
  return r.patterns.some((p) => p.number === n) ? n : null
}
