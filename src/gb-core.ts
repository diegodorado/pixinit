// What driving binjgb takes, shared by the game played (gb.ts) and the covers made in the background
// (gb-cover-worker.ts).

export const SCREEN_W = 160
export const SCREEN_H = 144

export const CPU_TICKS_PER_SECOND = 4194304
export const EVENT_UNTIL_TICKS = 4
/** Audio frames per buffer the emulator fills. */
export const AUDIO_FRAMES = 4096

/** What binjgb.js exports (its emscripten module), the part used here. */
export interface Binjgb {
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

/**
 * A copy of the ROM marked as for the original Game Boy only: no Color flag (0x143), no Super
 * Game Boy flag (0x146), the header checksum (0x14d) made again. A Color game made for both runs
 * in its 4 shades; one for the Color only shows the screen it shows on an original Game Boy.
 */
export function asOriginalGameBoy(rom: ArrayBuffer): Uint8Array {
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

/** Shades 0..3 as RGBA words (little-endian: the low byte is red). */
export const MARKERS = [0, 1, 2, 3].map((i) => (0xff000000 | i) >>> 0) as [number, number, number, number]
