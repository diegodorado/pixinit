// The Game Boy: binjgb (github.com/binji/binjgb, MIT, Ben Smith), its web build kept in public/gb/
// and loaded the first time a game is. Every game runs as the original Game Boy (no Color, no
// Super Game Boy), so a frame is 4 shades: the emulator's palette is set so a pixel's red byte is
// its shade, 0 the lightest to 3 the darkest, read straight back as stitches.

export const SCREEN_W = 160
export const SCREEN_H = 144

const CPU_TICKS_PER_SECOND = 4194304
const EVENT_NEW_FRAME = 1
const EVENT_AUDIO_BUFFER_FULL = 2
const EVENT_UNTIL_TICKS = 4
/** Audio frames per buffer the emulator fills. */
const AUDIO_FRAMES = 4096
const AUDIO_LATENCY_SEC = 0.1
/** At most this much game time per step (a hidden tab comes back without racing). */
const MAX_STEP_SEC = 5 / 60

/** What binjgb.js exports (its emscripten module), the part used here. */
interface Binjgb {
  HEAPU8: Uint8Array
  _malloc(size: number): number
  _free(ptr: number): void
  _emulator_new_simple(rom: number, size: number, sampleRate: number, audioFrames: number, colorCurve: number): number
  _emulator_delete(e: number): void
  _emulator_get_ticks_f64(e: number): number
  _emulator_run_until_f64(e: number, ticks: number): number
  _emulator_set_bw_palette_simple(
    e: number,
    type: number,
    white: number,
    light: number,
    dark: number,
    black: number,
  ): void
  _emulator_set_default_joypad_callback(e: number, joypad: number): void
  _joypad_new(): number
  _joypad_delete(joypad: number): void
  _get_frame_buffer_ptr(e: number): number
  _get_audio_buffer_ptr(e: number): number
  _get_audio_buffer_capacity(e: number): number
  [setter: `_set_joyp_${string}`]: (e: number, down: number) => void
}

declare global {
  interface Window {
    Binjgb?: (module: { locateFile: (path: string) => string }) => Promise<Binjgb>
  }
}

const base = `${import.meta.env.BASE_URL}gb/`
let loading: Promise<Binjgb> | null = null
let binjgb: Binjgb | null = null
/** The one game running (see GameBoy.start). */
let running: GameBoy | null = null

/** binjgb.js and its wasm, once. */
const loadBinjgb = () =>
  (loading ??= new Promise<Binjgb>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = `${base}binjgb.js`
    script.onload = () => window.Binjgb!({ locateFile: (path) => base + path }).then(resolve, reject)
    script.onerror = () => reject(new Error('The Game Boy could not be loaded'))
    document.head.append(script)
  }).catch((e) => {
    loading = null
    throw e
  }))

export type Button = 'up' | 'down' | 'left' | 'right' | 'a' | 'b' | 'start' | 'select'

const SETTER: Record<Button, string> = {
  up: '_set_joyp_up',
  down: '_set_joyp_down',
  left: '_set_joyp_left',
  right: '_set_joyp_right',
  a: '_set_joyp_A',
  b: '_set_joyp_B',
  start: '_set_joyp_start',
  select: '_set_joyp_select',
}

/** The ROM's title (header 0x134, up to 16 characters), title-cased; '' if none. */
export function romTitle(rom: Uint8Array): string {
  let s = ''
  for (let i = 0x134; i < 0x144; i++) {
    const c = rom[i]
    if (!c || c < 0x20 || c > 0x7e) break
    s += String.fromCharCode(c)
  }
  return s
    .trim()
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase())
}

/**
 * A copy of the ROM marked as for the original Game Boy only: no Color flag (0x143), no Super
 * Game Boy flag (0x146), the header checksum (0x14d) made again. A Color game made for both runs
 * in its 4 shades; one for the Color only shows the screen it shows on an original Game Boy.
 */
function asOriginalGameBoy(rom: ArrayBuffer): Uint8Array {
  // whole 32 KiB banks, as the emulator wants
  const out = new Uint8Array((rom.byteLength + 0x7fff) & ~0x7fff)
  out.set(new Uint8Array(rom))
  if (out.length < 0x150) return out
  out[0x143] = 0
  out[0x146] = 0
  let sum = 0
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - out[i] - 1) & 0xff
  out[0x14d] = sum
  return out
}

export class GameBoy {
  private e: number
  private joypad: number
  private leftoverTicks = 0
  private audioStart = 0
  /** No sound (the game runs on as ever). */
  muted = false
  /** The shades of the last frame, 0 (lightest) to 3, row by row. */
  readonly frame = new Uint8Array(SCREEN_W * SCREEN_H)

  /** Load the module (the first time) and start `rom`; every frame is handed to `onFrame`. */
  /** The emulator loaded (the first time; a no-op after). */
  static async ready() {
    binjgb = await loadBinjgb()
  }

  /**
   * Start `rom` (after `ready`); every frame is handed to `onFrame`. binjgb runs one game at a time
   * (its web wrapper keeps the emulator in globals: a second one alongside breaks its memory), so
   * the game running is ended first.
   */
  static start(rom: ArrayBuffer, audio: AudioContext, onFrame: (shades: Uint8Array) => void) {
    if (!binjgb) throw new Error('The Game Boy is not loaded yet')
    running?.destroy()
    const gb = new GameBoy(binjgb, rom, audio, onFrame)
    running = gb
    return gb
  }

  private constructor(
    private m: Binjgb,
    rom: ArrayBuffer,
    private audio: AudioContext,
    private onFrame: (shades: Uint8Array) => void,
  ) {
    const data = asOriginalGameBoy(rom)
    // the emulator owns the ROM's copy: emulator_delete frees it (so does a failed start, unless
    // the ROM was refused at once: a copy lost then, never one freed twice)
    const romPtr = m._malloc(data.length)
    m.HEAPU8.set(data, romPtr)
    this.e = m._emulator_new_simple(romPtr, data.length, audio.sampleRate, AUDIO_FRAMES, 0)
    if (!this.e) throw new Error('That is not a Game Boy game')
    // shade i comes out as red i: the same 4 for the background and both sprite palettes
    for (let type = 0; type < 3; type++) m._emulator_set_bw_palette_simple(this.e, type, ...MARKERS)
    // the buttons are read through the joypad callback
    this.joypad = m._joypad_new()
    m._emulator_set_default_joypad_callback(this.e, this.joypad)
  }

  setButton(button: Button, down: boolean) {
    this.m[SETTER[button] as `_set_joyp_${string}`](this.e, down ? 1 : 0)
  }

  /** Run the game for `sec` seconds of real time (at most a few frames). */
  run(sec: number) {
    const { m, e } = this
    const ticks = Math.min(sec, MAX_STEP_SEC) * CPU_TICKS_PER_SECOND
    const until = m._emulator_get_ticks_f64(e) + ticks - this.leftoverTicks
    for (;;) {
      const event = m._emulator_run_until_f64(e, until)
      if (event & EVENT_NEW_FRAME) this.readFrame()
      if (event & EVENT_AUDIO_BUFFER_FULL) this.pushAudio()
      if (event & EVENT_UNTIL_TICKS) break
    }
    this.leftoverTicks = m._emulator_get_ticks_f64(e) - until
  }

  /** After a pause: the clock starts again from now. */
  resume() {
    this.leftoverTicks = 0
    this.audioStart = 0
  }

  private readFrame() {
    const heap = this.m.HEAPU8
    const at = this.m._get_frame_buffer_ptr(this.e)
    const out = this.frame
    for (let i = 0, p = at; i < out.length; i++, p += 4) {
      const r = heap[p]
      // a marker (red 0..3, no green or blue); anything else (never, as all runs as the original
      // Game Boy) by its brightness
      out[i] = r < 4 && !heap[p + 1] && !heap[p + 2] ? r : 3 - Math.round(((r + heap[p + 1] + heap[p + 2]) / 765) * 3)
    }
    this.onFrame(out)
  }

  private pushAudio() {
    const { audio } = this
    if (this.muted || audio.state !== 'running') return
    const now = audio.currentTime
    if (this.audioStart < now) this.audioStart = now + AUDIO_LATENCY_SEC
    const samples = new Uint8Array(this.m.HEAPU8.buffer, this.m._get_audio_buffer_ptr(this.e), AUDIO_FRAMES * 2)
    const buffer = audio.createBuffer(2, AUDIO_FRAMES, audio.sampleRate)
    const left = buffer.getChannelData(0)
    const right = buffer.getChannelData(1)
    for (let i = 0; i < AUDIO_FRAMES; i++) {
      left[i] = (samples[2 * i] / 255) * VOLUME
      right[i] = (samples[2 * i + 1] / 255) * VOLUME
    }
    const source = audio.createBufferSource()
    source.buffer = buffer
    source.connect(audio.destination)
    source.start(this.audioStart)
    this.audioStart += AUDIO_FRAMES / audio.sampleRate
  }

  private destroyed = false

  /** End the game (again: nothing). */
  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    if (running === this) running = null
    const { m } = this
    m._emulator_delete(this.e)
    m._joypad_delete(this.joypad)
  }
}

/** Shades 0..3 as RGBA words (little-endian: the low byte is red). */
const MARKERS = [0, 1, 2, 3].map((i) => (0xff000000 | i) >>> 0) as [number, number, number, number]
const VOLUME = 0.5
