// A cover for a game never played: its title screen, found by letting it run by itself. Notices and
// logos go away on a timer; the title stays, waiting for Start. After it many games play a demo, which
// can last longer still, and come back to the title: so the first screen that stays long is taken,
// not the longest.
import {
  asOriginalGameBoy,
  AUDIO_FRAMES,
  type Binjgb,
  CPU_TICKS_PER_SECOND,
  EVENT_UNTIL_TICKS,
  MARKERS,
} from './gb-core.ts'

/** Game time looked at, at most, and how often. */
const RUN_SEC = 60
const EVERY_SEC = 0.2
/** A screen that's up this long isn't a notice, */
const LONG_SEC = 8
/** unless another is up over twice as long. */
const SHARE = 0.5
/** Once one has been up this long, it's enough: a title before it was up long already. */
const SETTLED_SEC = 15
/** Two frames are the same screen with fewer pixels changed than this (something moves, a text blinks). */
const SAME = 0.2
/** Blank: all but this much in one shade. */
const BLANK = 0.015

const differ = (a: Uint8Array, b: Uint8Array) => {
  let n = 0
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++
  return n / a.length
}

const isBlank = (f: Uint8Array) => {
  const n = [0, 0, 0, 0]
  for (const s of f) n[s]++
  return Math.max(...n) > f.length * (1 - BLANK)
}

/** The frame most like the others: every pixel as it mostly is, so none caught halfway. */
const typical = (frames: Uint8Array[]) => {
  const size = frames[0].length
  const counts = new Uint16Array(size * 4)
  for (const f of frames) for (let i = 0; i < size; i++) counts[i * 4 + f[i]]++
  let best = frames[0]
  let most = -1
  for (const f of frames) {
    let n = 0
    for (let i = 0; i < size; i++) n += counts[i * 4 + f[i]]
    if (n > most) {
      most = n
      best = f
    }
  }
  return best
}

/** The screens a game shows, from a frame of it every `everySec`. */
class Screens {
  /** In the order they first came up; one that comes back goes on. */
  private all: Uint8Array[][] = []
  private last: Uint8Array[] | undefined
  constructor(private everySec: number) {}

  /** Another frame; true once a screen has been up so long that the title is known. */
  add(f: Uint8Array): boolean {
    if (isBlank(f)) return false
    if (!this.last || differ(this.last[0], f) >= SAME) {
      this.last = this.all.find((s) => differ(s[0], f) < SAME)
      if (!this.last) {
        this.last = []
        this.all.push(this.last)
      }
    }
    this.last.push(f)
    return this.last.length * this.everySec >= SETTLED_SEC
  }

  /** The title screen; null if there was never anything on screen. */
  title(): Uint8Array | null {
    if (!this.all.length) return null
    const longest = this.all.reduce((a, b) => (b.length > a.length ? b : a))
    const long = this.all.find((s) => s.length * this.everySec >= LONG_SEC && s.length >= longest.length * SHARE)
    return typical(long ?? longest)
  }
}

/** The title screen among frames taken every `everySec`, looking no further than it takes. */
export function pickCover(frames: Iterable<Uint8Array>, everySec = EVERY_SEC): Uint8Array | null {
  const screens = new Screens(everySec)
  for (const f of frames) if (screens.add(f)) break
  return screens.title()
}

/** Run a game by itself, no buttons and no sound, and take its title screen. */
export function makeCover(m: Binjgb, rom: ArrayBuffer): Uint8Array | null {
  const data = asOriginalGameBoy(rom)
  const romPtr = m._malloc(data.length)
  m.HEAPU8.set(data, romPtr)
  // the emulator owns the copy, as in gb.ts
  const e = m._emulator_new_simple(romPtr, data.length, 44100, AUDIO_FRAMES, 0)
  if (!e) return null
  for (let type = 0; type < 3; type++) m._emulator_set_bw_palette_simple(e, type, ...MARKERS)
  const joypad = m._joypad_new()
  m._emulator_set_default_joypad_callback(e, joypad)
  function* run() {
    for (let sec = EVERY_SEC; sec <= RUN_SEC; sec += EVERY_SEC) {
      while (!(m._emulator_run_until_f64(e, sec * CPU_TICKS_PER_SECOND) & EVENT_UNTIL_TICKS));
      const at = m._get_frame_buffer_ptr(e)
      const f = new Uint8Array(160 * 144)
      // a pixel's red is its shade (MARKERS)
      for (let i = 0; i < f.length; i++) f[i] = m.HEAPU8[at + i * 4] & 3
      yield f
    }
  }
  const cover = pickCover(run())
  m._emulator_delete(e)
  m._joypad_delete(joypad)
  return cover
}
