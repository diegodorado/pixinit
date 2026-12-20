// The Game Boy view (experimental): a game played knitted in the yarns of the pattern on the canvas,
// lightest shade in the lightest yarn, every pixel kept: stitches are taller than wide, so a pixel
// is `aspect` stitches across (3 per 2 pixels at 1.5) and a row a row. The last 3 seconds are kept:
// zoom and pan to the part wanted (what is seen is what is kept), pause, step back through them, and
// add the frame seen to the library, at the resolution shown.
import { GameBoy, romTitle, SCREEN_H, SCREEN_W, type Button } from './gb.ts'
import { type BundledGame, coverUrl, GAMES, licenseUrl, romUrl } from './gb-games.ts'
import { PALETTES, paletteById } from './gb-palettes.ts'
import { hexToOklch } from './color.ts'
import { type Crop, losslessWidth, rowsFor, rowsPixelForPixel, sampleFrame } from './frame.ts'
import { KnitRenderer } from './knit-render.ts'
import type { Library } from './library.ts'
import { MAX_HEIGHT, MAX_WIDTH, MIN_SIZE, SLOTS, toRgba, type PatternState } from './pattern.ts'
import { clamp, escapeHtml as esc } from './util.ts'

export interface PlayViewHost {
  library: Library
  /** The yarns and stitch ratio of the pattern on the canvas: the game is knitted with them. */
  yarns(): { threads: string[]; aspect: number }
  closed(): void
}

/** Frames kept for stepping back: 3 seconds. */
const HISTORY = 180
const FPS = 60
const MARGIN = 24
const WHOLE: Crop = { x: 0, y: 0, w: SCREEN_W, h: SCREEN_H }
/** Zoom 1 is the whole screen; at 8 some 20 pixels across are left. */
const MAX_ZOOM = 8
const ZOOM_STEP = 1.25
const PALETTE_KEY = 'pixinit.play.palette'
const RES_KEY = 'pixinit.play.res'
const SOUND_KEY = 'pixinit.play.sound'

/**
 * How the screen is shown: its pixels as they are, or knitted with every pixel (`aspect` stitches
 * across per pixel), at the Game Boy's own 160 x 144 (a stitch a pixel: taller than the screen, as
 * stitches are), or at half of every pixel.
 */
type Res = 'pixels' | 'every' | 'original' | 'half'
const RESES: Res[] = ['pixels', 'every', 'original', 'half']
const RES_INFO: Record<Res, string> = {
  pixels: 'The screen as it is: square pixels, not knitted',
  every: 'Knitted, every pixel: 3 stitches across for 2 pixels',
  original: "Knitted at the Game Boy's own resolution: a stitch a pixel, a row a row (taller than the screen)",
  half: 'Knitted coarse: half the stitches of every pixel',
}

const KEYS: Record<string, Button> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyX: 'a',
  KeyZ: 'b',
  Enter: 'start',
  ShiftLeft: 'select',
  ShiftRight: 'select',
  Backspace: 'select',
}

/** A standard gamepad's buttons: the bottom face button is B, the right one A, as on a Game Boy. */
const PAD: [number, Button][] = [
  [0, 'b'],
  [1, 'a'],
  [8, 'select'],
  [9, 'start'],
  [12, 'up'],
  [13, 'down'],
  [14, 'left'],
  [15, 'right'],
]
/** The top face button pauses and plays. */
const PAD_PAUSE = 3

export function createPlayView(host: PlayViewHost) {
  const { library } = host
  const modal = document.getElementById('playModal')!
  const stage = modal.querySelector<HTMLElement>('.playStage')!
  const canvas = modal.querySelector<HTMLCanvasElement>('#playCanvas')!
  const picker = modal.querySelector<HTMLElement>('#playPicker')!
  const gamesEl = modal.querySelector<HTMLElement>('#playGames')!
  const gamesBtn = modal.querySelector<HTMLButtonElement>('#playGamesBtn')!
  const paletteBtn = modal.querySelector<HTMLButtonElement>('#playPaletteBtn')!
  const paletteMenu = modal.querySelector<HTMLElement>('#playPaletteMenu')!
  const keysBtn = modal.querySelector<HTMLButtonElement>('#playKeysBtn')!
  const keysPane = modal.querySelector<HTMLElement>('#playKeys')!
  const titleEl = modal.querySelector<HTMLElement>('#playTitle')!
  const noteEl = modal.querySelector<HTMLElement>('#playNote')!
  const pixelsCanvas = modal.querySelector<HTMLCanvasElement>('#playPixels')!
  const resEl = modal.querySelector<HTMLElement>('#playRes')!
  const soundBtn = modal.querySelector<HTMLButtonElement>('#playSoundBtn')!
  const romFile = modal.querySelector<HTMLInputElement>('#playRomFile')!
  const pauseBtn = modal.querySelector<HTMLButtonElement>('#playPauseBtn')!
  const closeBtn = modal.querySelector<HTMLButtonElement>('#playCloseBtn')!
  const capFacts = modal.querySelector<HTMLElement>('#playCapFacts')!
  const addBtn = modal.querySelector<HTMLButtonElement>('#playCapAddBtn')!
  const zoomBar = modal.querySelector<HTMLElement>('#playZoomBar')!
  const zoomPct = modal.querySelector<HTMLElement>('#playZoomPct')!
  const scrub = modal.querySelector<HTMLElement>('#playScrub')!
  const scrubRange = modal.querySelector<HTMLInputElement>('#playScrubRange')!
  const scrubTime = modal.querySelector<HTMLElement>('#playScrubTime')!
  const backBtn = modal.querySelector<HTMLButtonElement>('#playBackBtn')!
  const fwdBtn = modal.querySelector<HTMLButtonElement>('#playFwdBtn')!

  let knit: KnitRenderer | null = null
  let audio: AudioContext | null = null
  let gb: GameBoy | null = null
  let title = ''
  /** The bundled game playing (null: none, or a file of your own). */
  let game: BundledGame | null = null
  let paused = false
  let raf = 0
  let lastTime = 0
  let dirty = false

  // the view: zoomed about a point of the screen (in its pixels); the part seen, in whole pixels, is
  // what a capture keeps
  let zoom = 1
  let center = { x: SCREEN_W / 2, y: SCREEN_H / 2 }
  let crop: Crop = { ...WHOLE }
  /** CSS pixels per pixel of the screen, across and down, as last drawn. */
  let scale = { x: 1, y: 1 }

  /** The last frames, oldest first (buffers reused once there are HISTORY of them). */
  const frames: Uint8Array[] = []
  /** The frame shown while paused, an index in `frames`. */
  let at = 0

  // the yarns, read on opening: slot per shade, lightest yarn for the lightest shade
  let threads: string[] = []
  let aspect = 1.5
  let slotOf = [0, 1, 2, 3]

  let palette = paletteById(localStorage.getItem(PALETTE_KEY))
  let res: Res = RESES.find((r) => r === localStorage.getItem(RES_KEY)) ?? 'every'
  let sound = localStorage.getItem(SOUND_KEY) !== 'off'

  /** The shades' yarns: the palette's, or the canvas pattern's (the lightest for the lightest). */
  const readYarns = () => {
    const y = host.yarns()
    threads = [...(palette.colors ?? y.threads)]
    aspect = y.aspect
    slotOf = threads
      .slice(0, SLOTS)
      .map((t, slot) => ({ slot, L: hexToOklch(t).L }))
      .sort((p, q) => q.L - p.L)
      .map((s) => s.slot)
  }

  const dots = (colors: string[]) => colors.map((c) => `<i class="dot" style="background:${c}"></i>`).join('')

  const showPalette = () => {
    paletteBtn.innerHTML = `<span class="dots">${dots(threads.slice(0, SLOTS))}</span> ${esc(palette.name)} <i class="las la-angle-down"></i>`
    paletteMenu.innerHTML = PALETTES.map(
      (p) =>
        `<li role="menuitem" data-id="${p.id}"${p.id === palette.id ? ' class="selected"' : ''}><span class="dots">${dots(
          p.colors ?? host.yarns().threads.slice(0, SLOTS),
        )}</span>${esc(p.name)}</li>`,
    ).join('')
  }

  const togglePaletteMenu = (open = paletteMenu.hidden) => {
    paletteMenu.hidden = !open
    paletteBtn.classList.toggle('open', open)
    if (open) toggleKeys(false)
  }

  const toggleKeys = (open = keysPane.hidden) => {
    keysPane.hidden = !open
    keysBtn.classList.toggle('open', open)
    if (open) togglePaletteMenu(false)
  }
  keysBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    toggleKeys()
  })
  keysPane.addEventListener('click', (e) => e.stopPropagation())
  document.addEventListener('click', () => toggleKeys(false))

  const setPalette = (id: string) => {
    palette = paletteById(id)
    localStorage.setItem(PALETTE_KEY, palette.id)
    readYarns()
    showPalette()
    if (!picker.hidden) renderPicker()
    draw()
  }

  paletteBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    togglePaletteMenu()
  })
  paletteMenu.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('li')
    if (li) setPalette(li.dataset.id!)
    togglePaletteMenu(false)
  })
  document.addEventListener('click', () => togglePaletteMenu(false))

  /** `c` of a frame as `w` x `h` stitches, as an image in the yarns. */
  const imageOf = (shades: Uint8Array, c: Crop, w: number, h: number) => {
    const cells = sampleFrame(shades, SCREEN_W, c, w, h)
    for (let i = 0; i < cells.length; i++) cells[i] = slotOf[cells[i]]
    const image = new ImageData(w, h)
    toRgba(cells, threads, image.data)
    return { cells, image }
  }

  const shown = () => (frames.length ? (paused ? frames[at] : frames[frames.length - 1]) : null)

  /** Stitches across the whole screen is knitted in, at a resolution (`pixels`: every pixel). */
  const stitchesAcross = (r: Res) => {
    const every = losslessWidth(SCREEN_W, aspect)
    return r === 'original' ? SCREEN_W : r === 'half' ? Math.round(every / 2) : every
  }

  /** Rows for `c` at `w` stitches across: the screen's shape, or (the original) a row per row. */
  const rowsAt = (c: Crop, w: number, r: Res) => (r === 'original' ? rowsPixelForPixel(c, w) : rowsFor(c, w, aspect))

  /** What a capture keeps: the resolution shown (the pixels as they are: every pixel). */
  const capRes = (): Res => (res === 'pixels' ? 'every' : res)

  /** The screen's shape on the stage at a resolution, in stitch widths (pixels: square pixels). */
  const shapeOf = (r: Res) => {
    if (r === 'pixels') return { w: SCREEN_W, h: SCREEN_H }
    const w = stitchesAcross(r)
    return { w, h: rowsAt(WHOLE, w, r) * aspect }
  }

  /**
   * Where the screen goes on the stage, zoomed: the part of it seen, in whole pixels (the crop), and
   * where that is drawn. The screen stays over the room: centered while smaller, its edges out of it
   * while larger.
   */
  const layout = () => {
    const W = stage.clientWidth
    const H = stage.clientHeight
    if (!W || !H) return null
    const shape = shapeOf(res)
    const fit = Math.min((W - 2 * MARGIN) / shape.w, (H - 2 * MARGIN) / shape.h)
    const kx = (shape.w * fit * zoom) / SCREEN_W
    const ky = (shape.h * fit * zoom) / SCREEN_H
    scale = { x: kx, y: ky }
    const keep = (c: number, room: number, size: number) => {
      const half = room / 2
      return half >= size / 2 ? size / 2 : clamp(c, half, size - half)
    }
    center = { x: keep(center.x, (W - 2 * MARGIN) / kx, SCREEN_W), y: keep(center.y, (H - 2 * MARGIN) / ky, SCREEN_H) }
    const left = W / 2 - center.x * kx
    const top = H / 2 - center.y * ky
    const x0 = clamp(Math.round((MARGIN - left) / kx), 0, SCREEN_W - 1)
    const x1 = clamp(Math.round((W - MARGIN - left) / kx), x0 + 1, SCREEN_W)
    const y0 = clamp(Math.round((MARGIN - top) / ky), 0, SCREEN_H - 1)
    const y1 = clamp(Math.round((H - MARGIN - top) / ky), y0 + 1, SCREEN_H)
    crop = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    return { W, H, box: { x: left + x0 * kx, y: top + y0 * ky, w: crop.w * kx, h: crop.h * ky } }
  }

  /** The crop as stitches at a resolution: across, and the rows that follow. */
  const sizeAt = (r: Res) => {
    const w = Math.max(1, Math.round((crop.w * stitchesAcross(r)) / SCREEN_W))
    return { w, h: rowsAt(crop, w, r) }
  }

  const draw = () => {
    dirty = false
    const frame = shown()
    if (modal.hidden || !frame) return
    const placed = layout()
    if (!placed) return
    const { W, H, box } = placed
    pixelsCanvas.hidden = res !== 'pixels'
    canvas.hidden = res === 'pixels'
    if (res === 'pixels') {
      if (pixelsCanvas.width !== crop.w || pixelsCanvas.height !== crop.h) {
        pixelsCanvas.width = crop.w
        pixelsCanvas.height = crop.h
      }
      pixelsCanvas.getContext('2d')!.putImageData(imageOf(frame, crop, crop.w, crop.h).image, 0, 0)
      Object.assign(pixelsCanvas.style, {
        left: `${box.x}px`,
        top: `${box.y}px`,
        width: `${box.w}px`,
        height: `${box.h}px`,
      })
    } else {
      knit ??= new KnitRenderer(canvas)
      const { w, h } = sizeAt(res)
      knit.draw(imageOf(frame, crop, w, h).image, W, H, box)
    }
    zoomPct.textContent = `${Math.round(zoom * 100)}%`
    if (paused) showCapture()
  }

  /** Paused: what adding would keep, and why the needles would not take it, if they would not. */
  const capture = () => {
    const { w, h } = sizeAt(capRes())
    const why =
      w > MAX_WIDTH
        ? `over the ${MAX_WIDTH} needles: zoom in, or knit it coarser`
        : h > MAX_HEIGHT
          ? `over ${MAX_HEIGHT} rows: zoom in`
          : w < MIN_SIZE || h < MIN_SIZE
            ? `under ${MIN_SIZE}: zoom out`
            : ''
    return { w, h, why }
  }

  const showCapture = () => {
    const { w, h, why } = capture()
    capFacts.innerHTML = `<b>${w} × ${h}</b> stitches${why ? ` <span class="dim">· ${esc(why)}</span>` : ''}`
    addBtn.disabled = !!why
  }

  /** Zoom to `z`, the point of the stage at (`sx`, `sy`) (CSS pixels; default its middle) staying put. */
  const zoomTo = (z: number, sx = stage.clientWidth / 2, sy = stage.clientHeight / 2) => {
    const next = clamp(z, 1, MAX_ZOOM)
    const dx = sx - stage.clientWidth / 2
    const dy = sy - stage.clientHeight / 2
    // the pixel under the point, before and after
    const px = center.x + dx / scale.x
    const py = center.y + dy / scale.y
    const k = next / zoom
    zoom = next
    center = { x: px - dx / (scale.x * k), y: py - dy / (scale.y * k) }
    draw()
  }

  const fitView = () => {
    zoom = 1
    center = { x: SCREEN_W / 2, y: SCREEN_H / 2 }
    draw()
  }

  const onZoomBar = (e: Event) => !!(e.target as HTMLElement).closest('.zoomBar')

  // wheel or pinch zooms at the pointer, a drag pans, a double click shows the whole screen
  stage.addEventListener(
    'wheel',
    (e) => {
      if (!picker.hidden) return
      e.preventDefault()
      const r = stage.getBoundingClientRect()
      const delta = e.deltaY * (e.deltaMode === 1 ? 33 : 1)
      zoomTo(zoom * Math.exp(-delta * 0.002), e.clientX - r.left, e.clientY - r.top)
    },
    { passive: false },
  )
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !picker.hidden || onZoomBar(e)) return
    e.preventDefault()
    let last = { x: e.clientX, y: e.clientY }
    stage.setPointerCapture(e.pointerId)
    stage.classList.add('panning')
    const onMove = (m: PointerEvent) => {
      center = { x: center.x - (m.clientX - last.x) / scale.x, y: center.y - (m.clientY - last.y) / scale.y }
      last = { x: m.clientX, y: m.clientY }
      draw()
    }
    const end = () => {
      stage.removeEventListener('pointermove', onMove)
      stage.classList.remove('panning')
    }
    stage.addEventListener('pointermove', onMove)
    stage.addEventListener('pointerup', end, { once: true })
    stage.addEventListener('pointercancel', end, { once: true })
  })
  stage.addEventListener('dblclick', (e) => {
    if (picker.hidden && !onZoomBar(e)) fitView()
  })

  const keepFrame = (shades: Uint8Array) => {
    const buf = frames.length < HISTORY ? new Uint8Array(shades.length) : frames.shift()!
    buf.set(shades)
    frames.push(buf)
    dirty = true
  }

  // ---- the bar and the scrubber ----

  const showState = () => {
    titleEl.textContent = title
    resEl.innerHTML = RESES.map((r) => {
      const w = stitchesAcross(r)
      const label = r === 'pixels' ? 'Pixels' : `${w}×${rowsAt(WHOLE, w, r)}`
      return `<button data-res="${r}"${r === res ? ' class="selected"' : ''} title="${esc(RES_INFO[r])}">${label}</button>`
    }).join('')
    soundBtn.innerHTML = sound ? '<i class="las la-volume-up"></i>' : '<i class="las la-volume-mute"></i>'
    soundBtn.classList.toggle('off', !sound)
    gamesBtn.classList.toggle('selected', !picker.hidden)
    pauseBtn.innerHTML = paused ? '<i class="las la-play"></i> Play' : '<i class="las la-pause"></i> Capture'
    pauseBtn.title = paused
      ? 'Play on (Space)'
      : 'Pause to capture the frame: crop it, size it, add it to the library (Space)'
    pauseBtn.disabled = !gb || !picker.hidden
    zoomBar.hidden = !gb || !picker.hidden
    // the timeline and the capture are the game's: not over the games
    scrub.hidden = !paused || !frames.length || !picker.hidden
    if (!scrub.hidden) {
      scrubRange.max = String(frames.length - 1)
      scrubRange.value = String(at)
      scrubRange.style.setProperty('--p', `${frames.length > 1 ? (at / (frames.length - 1)) * 100 : 100}%`)
      const back = frames.length - 1 - at
      scrubTime.textContent = back ? `−${(back / FPS).toFixed(2)} s · frame −${back}` : 'now'
    }
  }

  let noteTimer = 0
  const note = (text: string) => {
    noteEl.textContent = text
    clearTimeout(noteTimer)
    noteTimer = window.setTimeout(() => (noteEl.textContent = ''), 4000)
  }

  const setPaused = (p: boolean) => {
    // the picker over the game: it stays paused
    if (!gb || p === paused || (!p && !picker.hidden)) return
    paused = p
    if (paused) {
      at = frames.length - 1
      audio?.suspend()
    } else {
      // play goes on from the game's last frame, not the one looked at
      gb.resume()
      audio?.resume()
    }
    releaseAll()
    showState()
    draw()
  }

  const stepTo = (i: number) => {
    if (!paused || !frames.length) return
    at = clamp(i, 0, frames.length - 1)
    showState()
    draw()
  }

  const save = () => {
    const frame = shown()
    if (!frame || !paused || !picker.hidden) return
    const { w, h, why } = capture()
    if (why) return note(`Not added: ${why}`)
    const state: PatternState = {
      width: w,
      height: h,
      aspect,
      cells: imageOf(frame, crop, w, h).cells,
      threads: [...threads],
      colors: SLOTS,
    }
    // still paused: step to another frame and add it too, or play on
    const item = library.add(state, title || 'Game Boy')
    note(`Kept “${item.name}” in the library`)
  }

  // ---- the games that come with pixinit ----

  /** Each game's cover as shades (its grays: white 0 to black 3), read once. */
  const covers = new Map<string, Promise<Uint8Array>>()
  const coverOf = (g: BundledGame) => {
    let p = covers.get(g.id)
    if (!p) {
      p = new Promise<Uint8Array>((resolve, reject) => {
        const img = new Image()
        img.onload = () => {
          const c = document.createElement('canvas')
          c.width = SCREEN_W
          c.height = SCREEN_H
          const ctx = c.getContext('2d', { willReadFrequently: true })!
          ctx.drawImage(img, 0, 0)
          const { data } = ctx.getImageData(0, 0, SCREEN_W, SCREEN_H)
          const shades = new Uint8Array(SCREEN_W * SCREEN_H)
          for (let i = 0; i < shades.length; i++) shades[i] = 3 - Math.round(data[i * 4] / 85)
          resolve(shades)
        }
        img.onerror = reject
        img.src = coverUrl(g)
      })
      covers.set(g.id, p)
    }
    return p
  }

  /** The cards: the cover in your yarns, what the game is, its credits, license and source. */
  const renderPicker = () => {
    gamesEl.innerHTML = `<div class="game own">
        <button class="play" data-own title="A Game Boy game of your own: .gb or .gbc">
          <span class="pic"><i class="las la-folder-open"></i></span>
          <b>Your own game</b>
          <span class="by">Open a .gb or .gbc file, or drop it here</span>
        </button>
      </div>`
    gamesEl.innerHTML += GAMES.map(
      (g) => `<div class="game${g.id === game?.id ? ' on' : ''}">
        <button class="play" data-id="${esc(g.id)}" title="Play ${esc(g.title)}">
          <canvas width="${SCREEN_W}" height="${SCREEN_H}"></canvas>
          <b>${esc(g.title)}</b>
          <span class="by">${esc(g.author)} · ${esc(g.kind)}</span>
        </button>
        ${g.credits ? `<span class="credits">${esc(g.credits)}</span>` : ''}
        <span class="links"><a href="${licenseUrl(g)}" target="_blank" rel="noopener">${esc(g.license)}</a> · <a href="${esc(g.source)}" target="_blank" rel="noopener">Source</a></span>
      </div>`,
    ).join('')
    gamesEl.querySelectorAll<HTMLCanvasElement>('.game:not(.own) canvas').forEach(async (c, i) => {
      const shades = await coverOf(GAMES[i]).catch(() => null)
      if (!shades) return
      const cells = new Uint8Array(shades.length)
      for (let j = 0; j < shades.length; j++) cells[j] = slotOf[shades[j]]
      const image = new ImageData(SCREEN_W, SCREEN_H)
      toRgba(cells, threads, image.data)
      c.getContext('2d')!.putImageData(image, 0, 0)
    })
  }

  const showPicker = (on: boolean) => {
    // over the games: paused; back on the game, paused where it was
    picker.hidden = !on
    if (on) {
      setPaused(true)
      renderPicker()
    }
    showState()
    draw()
  }

  gamesEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button.play')
    if (b?.dataset.own !== undefined) return romFile.click()
    const g = b && GAMES.find((x) => x.id === b.dataset.id)
    if (g) load(g)
  })
  gamesBtn.addEventListener('click', () => {
    if (picker.hidden) showPicker(true)
    // back to the game, paused where it was
    else if (gb) showPicker(false)
  })

  // ---- the game ----

  /** Loads asked for: when several overlap, the last one asked wins. */
  let loads = 0

  /** Start a game: one of the bundled ones, or a file of your own. */
  const load = async (from: BundledGame | File) => {
    // made on a click, so it may play
    audio ??= new AudioContext()
    const ticket = ++loads
    try {
      const read =
        from instanceof File
          ? from.arrayBuffer()
          : fetch(romUrl(from)).then((r) => {
              if (!r.ok) throw new Error(`${from.title} could not be loaded`)
              return r.arrayBuffer()
            })
      const [rom] = await Promise.all([read, GameBoy.ready()])
      if (ticket !== loads) return
      // in one go, nothing between: the game playing ends as the new one starts
      gb = null
      pressed.clear()
      frames.length = 0
      gb = GameBoy.start(rom, audio, keepFrame)
      gb.muted = !sound
      game = from instanceof File ? null : from
      title = game?.title ?? (romTitle(new Uint8Array(rom)) || (from as File).name.replace(/\.[^.]*$/, ''))
      picker.hidden = true
      frames.length = 0
      zoom = 1
      center = { x: SCREEN_W / 2, y: SCREEN_H / 2 }
      paused = false
      releaseAll()
      audio.resume()
      lastTime = 0
      note('')
    } catch (e) {
      // not a game: the one that was playing has ended too
      if (!gb) {
        game = null
        title = ''
        frames.length = 0
      }
      note(e instanceof Error ? e.message : String(e))
    }
    showState()
  }

  const loop = (time: number) => {
    raf = requestAnimationFrame(loop)
    pollPad()
    if (gb && !paused) {
      const sec = lastTime ? (time - lastTime) / 1000 : 1 / FPS
      gb.run(sec)
    }
    lastTime = time
    if (dirty) draw()
  }

  // ---- buttons: keyboard and gamepads, together ----

  const keysDown = new Set<Button>()
  const padDown = new Set<Button>()
  const pressed = new Set<Button>()

  const updateButtons = () => {
    if (!gb) return
    for (const b of Object.values(KEYS)) {
      const down = !paused && (keysDown.has(b) || padDown.has(b))
      if (down !== pressed.has(b)) {
        gb.setButton(b, down)
        if (down) pressed.add(b)
        else pressed.delete(b)
      }
    }
  }

  const releaseAll = () => {
    keysDown.clear()
    padDown.clear()
    updateButtons()
  }

  let padPause = false
  let padStep = 0
  const pollPad = () => {
    const pads = navigator.getGamepads?.() ?? []
    padDown.clear()
    let pause = false
    let step = 0
    for (const pad of pads) {
      if (!pad) continue
      for (const [i, b] of PAD) if (pad.buttons[i]?.pressed) padDown.add(b)
      const [x = 0, y = 0] = pad.axes
      if (x < -0.5) padDown.add('left')
      if (x > 0.5) padDown.add('right')
      if (y < -0.5) padDown.add('up')
      if (y > 0.5) padDown.add('down')
      if (pad.buttons[PAD_PAUSE]?.pressed) pause = true
    }
    // paused: left and right step through the frames
    if (padDown.has('left')) step = -1
    if (padDown.has('right')) step = 1
    if (pause && !padPause) setPaused(!paused)
    padPause = pause
    if (paused && step && step !== padStep) stepTo(at + step)
    padStep = step
    updateButtons()
  }

  document.addEventListener('keydown', (e) => {
    if (modal.hidden || e.ctrlKey || e.metaKey || e.altKey) return
    // Escape closes the menus, then the view
    if (e.key === 'Escape' && (!paletteMenu.hidden || !keysPane.hidden)) {
      e.stopPropagation()
      togglePaletteMenu(false)
      toggleKeys(false)
      return
    }
    if ((e.target as HTMLElement).matches('input:not([type=range]), textarea, select')) return
    if (paused && picker.hidden && e.key === 'Enter') {
      e.preventDefault()
      save()
      return
    }
    if (e.code === 'Space') {
      e.preventDefault()
      if (!e.repeat) setPaused(!paused)
      return
    }
    if (picker.hidden && ['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(e.code)) {
      e.preventDefault()
      if (e.code === 'Digit0' || e.code === 'Numpad0') fitView()
      else zoomTo(e.code === 'Equal' || e.code === 'NumpadAdd' ? zoom * ZOOM_STEP : zoom / ZOOM_STEP)
      return
    }
    if (e.code === 'KeyM') {
      e.preventDefault()
      if (!e.repeat) toggleSound()
      return
    }
    if (paused && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      e.preventDefault()
      stepTo(at + (e.code === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1))
      return
    }
    const b = KEYS[e.code]
    if (!b || !gb) return
    e.preventDefault()
    keysDown.add(b)
    updateButtons()
  })
  document.addEventListener('keyup', (e) => {
    const b = KEYS[e.code]
    if (!b || modal.hidden) return
    keysDown.delete(b)
    updateButtons()
  })
  // keys let go while away
  window.addEventListener('blur', releaseAll)

  resEl.addEventListener('click', (e) => {
    const r = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.res as Res | undefined
    if (!r) return
    res = r
    localStorage.setItem(RES_KEY, res)
    showState()
    draw()
  })
  const toggleSound = () => {
    sound = !sound
    localStorage.setItem(SOUND_KEY, sound ? 'on' : 'off')
    if (gb) gb.muted = !sound
    showState()
  }
  soundBtn.addEventListener('click', toggleSound)
  romFile.addEventListener('change', () => {
    const file = romFile.files?.[0]
    romFile.value = ''
    if (file) load(file)
  })
  stage.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
  })
  stage.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files[0]
    if (!file) return
    e.preventDefault()
    e.stopPropagation()
    load(file)
  })
  pauseBtn.addEventListener('click', () => setPaused(!paused))
  closeBtn.addEventListener('click', () => close())
  addBtn.addEventListener('click', save)
  modal.querySelector('#playZoomInBtn')!.addEventListener('click', () => zoomTo(zoom * ZOOM_STEP))
  modal.querySelector('#playZoomOutBtn')!.addEventListener('click', () => zoomTo(zoom / ZOOM_STEP))
  modal.querySelector('#playZoomFitBtn')!.addEventListener('click', fitView)
  scrubRange.addEventListener('input', () => stepTo(Number(scrubRange.value)))
  backBtn.addEventListener('click', () => stepTo(at - 1))
  fwdBtn.addEventListener('click', () => stepTo(at + 1))
  // buttons don't keep the focus: Space and Enter are the game's
  modal.addEventListener('mousedown', (e) => {
    if ((e.target as HTMLElement).closest('button')) e.preventDefault()
  })
  const resized = new ResizeObserver(draw)
  resized.observe(stage)

  /** Open: a game left here waits, paused. */
  const open = () => {
    modal.hidden = false
    readYarns()
    showPalette()
    if (!gb) showPicker(true)
    showState()
    draw()
    lastTime = 0
    raf = requestAnimationFrame(loop)
  }

  const close = () => {
    if (modal.hidden) return
    setPaused(true)
    togglePaletteMenu(false)
    toggleKeys(false)
    cancelAnimationFrame(raf)
    modal.hidden = true
    host.closed()
  }

  return {
    open,
    close,
    get isOpen() {
      return !modal.hidden
    },
  }
}
