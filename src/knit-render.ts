// The knitted look drawn once per change: one quad, the pattern as a texture, no animation loop.
// Used by every knitted view. Three stitches to choose from, for the whole app (a setting kept
// in the browser): changed, every knitted view on the page draws itself again with it.
import classicShader from './knit-classic.frag?raw'
import woolShader from './knit-wool.frag?raw'
import roundShader from './knit-round.frag?raw'

export const STITCHES = {
  classic: { label: 'Classic', hint: 'The first one: fibers and blotches across the fabric', shader: classicShader },
  wool: { label: 'Wool', hint: 'Fibers and grain in each stitch', shader: woolShader },
  round: { label: 'Round', hint: 'Rounder stitches, with soft edges', shader: roundShader },
} as const
export type Stitch = keyof typeof STITCHES

const STITCH_KEY = 'pixinit.stitch'
const saved = localStorage.getItem(STITCH_KEY)
let stitch: Stitch = saved && saved in STITCHES ? (saved as Stitch) : 'round'

/** Every renderer on the page, to draw again when the stitch changes. */
const renderers = new Set<KnitRenderer>()

export const currentStitch = () => stitch

/** The stitch for every knitted view; `keep` false: only tried (shown, not kept for next time). */
export const setStitch = (next: Stitch, keep = true) => {
  if (keep) localStorage.setItem(STITCH_KEY, next)
  if (next === stitch) return
  stitch = next
  for (const r of renderers) r.redraw()
}

const VERTEX = `
attribute vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`

export class KnitRenderer {
  private gl: WebGLRenderingContext
  private texture: WebGLTexture
  private uniforms!: Record<'resolution' | 'texResolution' | 'tex' | 'origin' | 'size', WebGLUniformLocation | null>
  /** Each stitch's program, made the first time it's drawn with. */
  private programs = new Map<Stitch, WebGLProgram>()
  private stitch: Stitch | null = null
  /** The last draw, to draw again with another stitch. */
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
    this.useStitch(stitch)
    renderers.add(this)
  }

  /** Draw with `s` from now on (its program made the first time). */
  private useStitch(s: Stitch) {
    if (this.stitch === s) return
    const { gl } = this
    let program = this.programs.get(s)
    if (!program) {
      program = gl.createProgram()!
      for (const [type, src] of [
        [gl.VERTEX_SHADER, VERTEX],
        [gl.FRAGMENT_SHADER, STITCHES[s].shader],
      ] as const) {
        const shader = gl.createShader(type)!
        gl.shaderSource(shader, src)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(shader)}`)
        gl.attachShader(program, shader)
      }
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Shader: ${gl.getProgramInfoLog(program)}`)
      this.programs.set(s, program)
    }
    this.stitch = s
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
    this.useStitch(stitch)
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
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }
}
