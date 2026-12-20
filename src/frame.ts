// A game frame (a shade per pixel) as stitches: a crop of it, at any size. Stitches are taller than
// wide (the stitch ratio), so keeping the screen's shape takes `aspect` stitches across per pixel.

export interface Crop {
  x: number
  y: number
  w: number
  h: number
}

/** Stitches across that keep every pixel of `cropW` pixels: `aspect` per pixel (3 per 2 at 1.5). */
export const losslessWidth = (cropW: number, aspect: number) => Math.round(cropW * aspect)

/** Rows of stitches that keep the crop's shape at `width` stitches across. */
export const rowsFor = (crop: Crop, width: number, aspect: number) =>
  Math.max(1, Math.round((crop.h * width) / (crop.w * aspect)))

/** Rows of stitches at `width` across when each pixel is as many rows as stitches (taller than the crop). */
export const rowsPixelForPixel = (crop: Crop, width: number) => Math.max(1, Math.round((crop.h * width) / crop.w))

/** Per output cell along one side, the source pixels it covers and how much of each. */
function spans(start: number, size: number, n: number): [number, number][][] {
  const step = size / n
  return Array.from({ length: n }, (_, o) => {
    const a = start + o * step
    const b = a + step
    const out: [number, number][] = []
    for (let i = Math.floor(a); i < Math.ceil(b - 1e-9); i++) {
      const w = Math.min(b, i + 1) - Math.max(a, i)
      if (w > 1e-9) out.push([i, w])
    }
    return out
  })
}

/**
 * `crop` of a frame `frameW` pixels wide as `outW` x `outH` cells: each cell the shade that covers
 * most of its area (the darker one on a tie), so growing repeats pixels and shrinking keeps lines.
 */
export function sampleFrame(
  shades: Uint8Array,
  frameW: number,
  crop: Crop,
  outW: number,
  outH: number,
  levels = 4,
): Uint8Array {
  const xs = spans(crop.x, crop.w, outW)
  const ys = spans(crop.y, crop.h, outH)
  const out = new Uint8Array(outW * outH)
  const weight = new Float64Array(levels)
  for (let oy = 0; oy < outH; oy++) {
    for (let ox = 0; ox < outW; ox++) {
      weight.fill(0)
      for (const [y, wy] of ys[oy]) {
        const row = y * frameW
        for (const [x, wx] of xs[ox]) weight[shades[row + x]] += wy * wx
      }
      let best = 0
      for (let s = 1; s < levels; s++) if (weight[s] >= weight[best] - 1e-9) best = s
      out[oy * outW + ox] = best
    }
  }
  return out
}
