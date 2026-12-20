// The yarns note an earlier pixinit wrote in the machine's memory, read back by the command-line
// pull (scripts/brother-pull.ts) to show those patterns with their yarns. Nothing writes it now:
// the app keeps the yarns in its library. The machine stores only stitches and color numbers,
// and never reads this note.
//
// The note sat in the free space at a fixed place, past the largest pattern table the machine
// can have (98 patterns + the empty slot); a checksum tells whether it is whole.
//
//   "CKY1"  u8 count  count × entry  u32 FNV-1a of all before
//   entry:  u16 number, u32 stitch fingerprint, u8 colors, u16 aspect × 1000,
//           u16 picture width, u16 picture height, u8 track, u8 tracks, colors × rgb
import { fnv1a } from '../../util.ts'
import type { Pattern } from './pattern.ts'
import { isPageModel, trackSize, type Model } from './track.ts'

/** Past 99 table entries of 7 bytes. */
export const YARNS_AT = 704
const MAGIC = [0x43, 0x4b, 0x59, 0x31] // CKY1
const HEADER = 4 + 1
const CHECKSUM = 4
const MAX_COLORS = 9
const ENTRY_FIXED = 15

/** Whether this model's memory could carry the note: whole-memory models with room for it. */
const carriesYarns = (model: Model) => !isPageModel(model) && trackSize(model) >= 16 * 1024

export interface Yarns {
  /** Yarn colors per slot, slot 0 first. */
  threads: string[]
  colors: number
  /** Stitch height / width. */
  aspect: number
  /** The whole picture it was cut from: a tall one was split over several tracks. */
  width: number
  height: number
  track: number
  tracks: number
}

interface Numbered extends Pattern {
  number: number
}

/** The stitches' fingerprint the note was keyed by: FNV-1a of size, stitches and memo. */
const fingerprint = (p: Pattern) => {
  const n = p.width * p.height
  const bytes = new Uint8Array(4 + n + p.height)
  bytes.set([p.width >> 8, p.width, p.height >> 8, p.height])
  for (let i = 0; i < n; i++) bytes[4 + i] = p.stitches[i] ? 1 : 0
  for (let i = 0; i < p.height; i++) bytes[4 + n + i] = p.memo?.[i] ?? 0
  return fnv1a(bytes)
}

/** The yarns noted for each stored pattern (by number), if the note is there, whole, and the pattern unchanged. */
export function readYarns(model: Model, data: Uint8Array, patterns: Numbered[]): Map<number, Yarns> {
  const found = new Map<number, Yarns>()
  if (!carriesYarns(model) || data.length !== trackSize(model)) return found
  const d = data
  if (MAGIC.some((b, i) => d[YARNS_AT + i] !== b)) return found
  const u16 = (i: number) => (d[i] << 8) | d[i + 1]
  const u32 = (i: number) => ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0
  const count = d[YARNS_AT + 4]
  const entries: { number: number; key: number; yarns: Yarns }[] = []
  let i = YARNS_AT + HEADER
  for (let n = 0; n < count; n++) {
    if (i + ENTRY_FIXED > d.length) return found
    const colors = d[i + 6]
    if (colors < 1 || colors > MAX_COLORS || i + ENTRY_FIXED + 3 * colors > d.length) return found
    const threads = Array.from({ length: colors }, (_, c) => {
      const at = i + ENTRY_FIXED + 3 * c
      return `#${[d[at], d[at + 1], d[at + 2]].map((b) => b.toString(16).padStart(2, '0')).join('')}`
    })
    entries.push({
      number: u16(i),
      key: u32(i + 2),
      yarns: {
        colors,
        threads,
        aspect: u16(i + 7) / 1000,
        width: u16(i + 9),
        height: u16(i + 11),
        track: d[i + 13],
        tracks: d[i + 14],
      },
    })
    i += ENTRY_FIXED + 3 * colors
  }
  if (i + CHECKSUM > d.length || u32(i) !== fnv1a(d, YARNS_AT, i)) return found
  for (const e of entries) {
    const p = patterns.find((q) => q.number === e.number)
    // a pattern changed on the machine keeps its number but not its stitches: its note no longer applies
    if (p && fingerprint(p) === e.key) found.set(e.number, e.yarns)
  }
  return found
}
