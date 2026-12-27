// The knitted look drawn once per change: one quad, the pattern as a texture, no animation loop.
// Used by every knitted view. How the stitches look is one setting for the whole app (kept in
// the browser): a preset (Classic, the first shader; Wool; Round) or your own (Custom). Changed,
// every knitted view on the page draws itself again with it.
import knitShader from './knit.frag?raw'

/** The stitch's parts, each a uniform of knit.frag (u_<name>). */
export interface StitchParams {
  round: number
  edges: number
  fibers: number
  grain: number
  blotches: number
  variation: number
  wobble: number
  sheen: number
  brightness: number
}
const PARAM_NAMES: (keyof StitchParams)[] = [
  'round',
  'edges',
  'fibers',
  'grain',
  'blotches',
  'variation',
  'wobble',
  'sheen',
  'brightness',
]

/** The sliders: each part's range, and what its ends mean. */
export const PARAM_INFO: Record<
  keyof StitchParams,
  { label: string; min: number; max: number; step: number; hint: string }
> = {
  round: {
    label: 'Roundness',
    min: 0,
    max: 0.3,
    step: 0.01,
    hint: 'How much the V bends at its tip instead of folding',
  },
  edges: { label: 'Edges', min: 0, max: 1, step: 0.01, hint: "A soft rim that rounds each leg's ends" },
  fibers: {
    label: 'Fibers',
    min: 0,
    max: 1,
    step: 0.01,
    hint: 'Across the whole fabric (0) or each stitch its own (1)',
  },
  grain: {
    label: 'Grain',
    min: 0,
    max: 1,
    step: 0.01,
    hint: 'Coarse, across the fabric (0), or fine, in each stitch (1)',
  },
  blotches: { label: 'Blotches', min: 0, max: 1, step: 0.01, hint: 'Large light and dark patches across the fabric' },
  variation: {
    label: 'Variation',
    min: 0,
    max: 1,
    step: 0.01,
    hint: 'Each stitch a little lighter or darker than its neighbors',
  },
  wobble: {
    label: 'Wobble',
    min: 0,
    max: 1,
    step: 0.01,
    hint: 'A perfect grid (0), or bent: rows sag, columns lean (1)',
  },
  sheen: {
    label: 'Sheen',
    min: 0.3,
    max: 0.7,
    step: 0.01,
    hint: 'Light on the fibers of black yarns: blacker (0.3), or more fibers seen (0.7)',
  },
  brightness: { label: 'Brightness', min: 0.5, max: 1.6, step: 0.01, hint: 'Lighter or darker overall' },
}

/** The earlier shaders' looks. */
export const PRESETS = {
  classic: {
    label: 'Classic',
    hint: 'The first one: fibers and blotches across the fabric',
    params: {
      round: 0,
      edges: 0,
      fibers: 0,
      grain: 0,
      blotches: 1,
      variation: 0,
      wobble: 0,
      sheen: 0.4,
      brightness: 1,
    },
  },
  wool: {
    label: 'Wool',
    hint: 'Fibers and grain in each stitch',
    params: {
      round: 0,
      edges: 0,
      fibers: 1,
      grain: 1,
      blotches: 0,
      variation: 1,
      wobble: 0,
      sheen: 0.4,
      brightness: 1,
    },
  },
  round: {
    label: 'Round',
    hint: 'Rounder stitches, with soft edges',
    // 0.52 / 0.47: as bright as Wool with the edges' rims
    params: {
      round: 0.12,
      edges: 1,
      fibers: 1,
      grain: 1,
      blotches: 0,
      variation: 1,
      wobble: 0,
      sheen: 0.4,
      brightness: 0.52 / 0.47,
    },
  },
} as const satisfies Record<string, { label: string; hint: string; params: StitchParams }>
export type Preset = keyof typeof PRESETS
/** What the setting is: a preset, or your own. */
export type StitchChoice = Preset | 'custom'

const STITCH_KEY = 'pixinit.stitch'
interface Saved {
  choice: StitchChoice
  custom: StitchParams | null
}
const load = (): Saved => {
  const raw = localStorage.getItem(STITCH_KEY)
  // a preset's name: the switcher before its sliders
  if (raw && raw in PRESETS) return { choice: raw as Preset, custom: null }
  try {
    const saved = JSON.parse(raw ?? '') as Saved
    if (saved.choice === 'custom' ? saved.custom : saved.choice in PRESETS)
      return { choice: saved.choice, custom: saved.custom ? { ...PRESETS.round.params, ...saved.custom } : null }
  } catch {}
  return { choice: 'round', custom: null }
}
let saved = load()
const paramsOf = (choice: StitchChoice): StitchParams =>
  choice === 'custom' ? (saved.custom ?? PRESETS.round.params) : PRESETS[choice].params
let params: StitchParams = { ...paramsOf(saved.choice) }

/** Every renderer on the page, to draw again when the stitch changes; and who shows the setting. */
const renderers = new Set<KnitRenderer>()
const listeners = new Set<() => void>()
let redrawFrame = 0
const changed = () => {
  // once per frame, however fast a slider moves
  cancelAnimationFrame(redrawFrame)
  redrawFrame = requestAnimationFrame(() => {
    for (const r of renderers) r.redraw()
  })
  for (const f of listeners) f()
}

export const stitchParams = (): Readonly<StitchParams> => params
/** The choice kept (a preset, or Custom). */
export const stitchChoice = () => saved.choice
export const onStitchChange = (f: () => void) => listeners.add(f)
/** Whether there are settings of your own to go back to. */
export const hasCustom = () => saved.custom !== null
const keep = () => localStorage.setItem(STITCH_KEY, JSON.stringify(saved))

/** A preset or your own; `keepIt` false: only tried (shown, until another is set). */
export const applyPreset = (choice: StitchChoice, keepIt = true) => {
  params = { ...paramsOf(choice) }
  if (keepIt) {
    saved = { ...saved, choice }
    keep()
  }
  changed()
}

/** One part moved: the setting is your own now (Custom), kept. */
export const setStitchParam = (name: keyof StitchParams, value: number) => {
  params = { ...params, [name]: value }
  saved = { choice: 'custom', custom: { ...params } }
  keep()
  changed()
}

const VERTEX = `
attribute vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`

export class KnitRenderer {
  private gl: WebGLRenderingContext
  private texture: WebGLTexture
  private uniforms: Record<'resolution' | 'texResolution' | 'tex' | 'origin' | 'size', WebGLUniformLocation | null>
  private paramUniforms: Record<keyof StitchParams, WebGLUniformLocation | null>
  /** The last draw, to draw again when the stitch changes. */
  private last: Parameters<KnitRenderer['draw']> | null = null

  constructor(readonly canvas: HTMLCanvasElement) {
    // kept after drawing, so the canvas can be saved as an image
    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: false })
    if (!gl) throw new Error('WebGL is not available')
    this.gl = gl
    // two triangles over the whole canvas
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
    // one texel per stitch, sampled as is (any size: clamped, no mipmaps)
    this.texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    // the pattern's first row at the top (GL counts rows from the bottom)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    const program = gl.createProgram()!
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, knitShader],
    ] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, src)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(shader)}`)
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Shader: ${gl.getProgramInfoLog(program)}`)
    gl.useProgram(program)
    const position = gl.getAttribLocation(program, 'a_position')
    gl.enableVertexAttribArray(position)
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
    this.uniforms = {
      resolution: gl.getUniformLocation(program, 'u_resolution'),
      texResolution: gl.getUniformLocation(program, 'u_tex0Resolution'),
      tex: gl.getUniformLocation(program, 'u_tex0'),
      origin: gl.getUniformLocation(program, 'u_origin'),
      size: gl.getUniformLocation(program, 'u_size'),
    }
    this.paramUniforms = Object.fromEntries(
      PARAM_NAMES.map((n) => [n, gl.getUniformLocation(program, `u_${n}`)]),
    ) as Record<keyof StitchParams, WebGLUniformLocation | null>
    renderers.add(this)
  }

  /** The last picture again, with the stitch now chosen. */
  redraw() {
    if (this.last) this.draw(...this.last)
  }

  /** Let the GPU context go (a renderer made for one picture, like an export). */
  dispose() {
    renderers.delete(this)
    this.last = null
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  /**
   * Draw `pattern` (one pixel per stitch) knitted, on a canvas of `cssW` x `cssH` (by default its
   * shown size) at `dpr` pixels per CSS pixel. The pattern fills `rect` (CSS pixels from the
   * canvas's top left, by default the whole canvas); the rest is transparent. Zoomed in, the rect
   * is larger than the canvas and only the part in view is drawn.
   */
  draw(
    pattern: HTMLCanvasElement | ImageData,
    cssW = this.canvas.clientWidth,
    cssH = this.canvas.clientHeight,
    rect = { x: 0, y: 0, w: cssW, h: cssH },
    dpr = window.devicePixelRatio || 1,
  ) {
    this.last = [pattern, cssW, cssH, rect, dpr]
    const { gl, canvas } = this
    const w = Math.max(1, Math.round(cssW * dpr))
    const h = Math.max(1, Math.round(cssH * dpr))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pattern)
    gl.uniform2f(this.uniforms.resolution, w, h)
    gl.uniform2f(this.uniforms.texResolution, pattern.width, pattern.height)
    gl.uniform1i(this.uniforms.tex, 0)
    // GL counts rows from the bottom
    gl.uniform2f(this.uniforms.origin, rect.x * dpr, h - (rect.y + rect.h) * dpr)
    gl.uniform2f(this.uniforms.size, rect.w * dpr, rect.h * dpr)
    for (const n of PARAM_NAMES) gl.uniform1f(this.paramUniforms[n], params[n])
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }
}
