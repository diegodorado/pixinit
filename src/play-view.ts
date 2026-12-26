// The Game Boy view (experimental): a game played knitted in the yarns of the pattern on the canvas,
// lightest shade in the lightest yarn, every pixel kept: stitches are taller than wide, so a pixel
// is `aspect` stitches across (3 per 2 pixels at 1.5) and a row a row. The last distinct frames are
// kept (a still screen is one): pause, step back through them, crop on sliders (the part kept, shown as large as it goes; playing
// shows it all), and add the frame to the library at the resolution shown.
// Games of your own are kept in the browser, to play again from the games list.
import { GameBoy, romTitle, SCREEN_H, SCREEN_W, type Button } from './gb.ts'
import { type BundledGame, coverUrl, GAMES, licenseUrl, romUrl } from './gb-games.ts'
import { PALETTES, paletteById } from './gb-palettes.ts'
import { deleteRom, getRom, listRoms, type SavedRom, saveRom, setCover } from './gb-roms.ts'
import { hexToOklch } from './color.ts'
import { type Crop, losslessWidth, rowsFor, rowsPixelForPixel, sampleFrame } from './frame.ts'
import { KnitRenderer } from './knit-render.ts'
import { mountStitchMenu } from './stitch-menu.ts'
import type { Library } from './library.ts'
import { MAX_HEIGHT, MAX_WIDTH, MIN_SIZE, SLOTS, toRgba, type PatternState } from './pattern.ts'
import { clamp, escapeHtml as esc } from './util.ts'

export interface PlayViewHost {
  library: Library
  /** The yarns and stitch ratio of the pattern on the canvas: the game is knitted with them. */
  yarns(): { threads: string[]; aspect: number }
  closed(): void
}

/** Distinct frames kept for stepping back: 3 seconds when every one moves, longer when some don't. */
const HISTORY = 180
const FPS = 60
const MARGIN = 24
const WHOLE: Crop = { x: 0, y: 0, w: SCREEN_W, h: SCREEN_H }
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
  const paletteBtn = modal.querySelector<HTMLButtonElement>('#playPaletteBtn')!
  const paletteMenu = modal.querySelector<HTMLElement>('#playPaletteMenu')!
  const keysBtn = modal.querySelector<HTMLButtonElement>('#playKeysBtn')!
  const keysPane = modal.querySelector<HTMLElement>('#playKeys')!
  const titleEl = modal.querySelector<HTMLElement>('#playTitle')!
  const noteEl = modal.querySelector<HTMLElement>('#playNote')!
  const pixelsCanvas = modal.querySelector<HTMLCanvasElement>('#playPixels')!
  const resEl = modal.querySelector<HTMLElement>('#playRes')!
  const stitchEl = modal.querySelector<HTMLElement>('#playStitch')!
  mountStitchMenu(stitchEl)
  const soundBtn = modal.querySelector<HTMLButtonElement>('#playSoundBtn')!
  const romFile = modal.querySelector<HTMLInputElement>('#playRomFile')!
  const pauseBtn = modal.querySelector<HTMLButtonElement>('#playPauseBtn')!
  const closeBtn = modal.querySelector<HTMLButtonElement>('#playCloseBtn')!
  const capFacts = modal.querySelector<HTMLElement>('#playCapFacts')!
  const cropSize = modal.querySelector<HTMLElement>('#playCropSize')!
  const addBtn = modal.querySelector<HTMLButtonElement>('#playCapAddBtn')!
  /** Paused on a game: the crop's sliders, what would be kept, and Add, on the right. */
  const cropPane = modal.querySelector<HTMLElement>('#playCapture')!
  const dialog = modal.querySelector<HTMLElement>('.dialog.play')!
  const fullBtn = modal.querySelector<HTMLButtonElement>('#playFullBtn')!
  const scrub = modal.querySelector<HTMLElement>('#playScrub')!
  const scrubRange = modal.querySelector<HTMLInputElement>('#playScrubRange')!
  const scrubTime = modal.querySelector<HTMLElement>('#playScrubTime')!

  let knit: KnitRenderer | null = null
  let audio: AudioContext | null = null
  let gb: GameBoy | null = null
  let title = ''
  let paused = false
  let raf = 0
  let lastTime = 0
  let dirty = false

  /** The part of the screen shown and kept, in its pixels: a game's, until another starts. */
  let crop: Crop = { ...WHOLE }
  /** The crop before rounding to whole pixels: a gesture's small steps add up. */
  let fine: Crop = { ...WHOLE }
  /** Where the part shown was drawn on the stage, in CSS pixels. */
  let shownBox = { x: 0, y: 0, w: 1, h: 1 }
  /** The game of your own playing (kept in the browser), if one is. */
  let own: SavedRom | null = null

  /** The last frames, each unlike the one before, oldest first (buffers reused once there are HISTORY of them). */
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
    else endPreview()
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

  /** The game and the covers in a palette (the button and the menu say the one kept). */
  const applyPalette = (id: string) => {
    palette = paletteById(id)
    readYarns()
    if (!picker.hidden) repaintCovers()
    draw()
  }

  const setPalette = (id: string) => {
    applyPalette(id)
    localStorage.setItem(PALETTE_KEY, palette.id)
    showPalette()
  }

  // a palette under the pointer is shown a while: off the menu, or the menu closed, the one kept
  const endPreview = () => {
    const kept = paletteById(localStorage.getItem(PALETTE_KEY))
    if (palette.id !== kept.id) applyPalette(kept.id)
  }
  paletteMenu.addEventListener('mouseover', (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('li')?.dataset.id
    if (id && id !== palette.id) applyPalette(id)
  })
  paletteMenu.addEventListener('mouseleave', endPreview)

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

  /**
   * The grid a crop keeps to at a resolution, in screen pixels: a stitch of the whole screen at
   * it, so a cropped stitch is the same stitch as uncropped (at 240×144 a stitch is 2/3 of a
   * pixel wide). Pixels: whole pixels that are also whole stitches at the capture's resolution.
   */
  const gridOf = (r: Res): { x: number; y: number } => {
    if (r === 'pixels') {
      const g = gridOf(capRes())
      const whole = (s: number) => [1, 2, 3, 4, 5, 6].find((k) => Math.abs(k / s - Math.round(k / s)) < 1e-6) ?? 1
      return { x: whole(g.x), y: whole(g.y) }
    }
    const w = stitchesAcross(r)
    return { x: SCREEN_W / w, y: SCREEN_H / rowsAt(WHOLE, w, r) }
  }

  /** `c` (on the grid) as stitches at a resolution: across and down. */
  const sizeAt = (c: Crop, r: Res) => {
    const g = gridOf(r)
    return { w: Math.max(1, Math.round(c.w / g.x)), h: Math.max(1, Math.round(c.h / g.y)) }
  }

  /** What the stage shows: paused on a game, the crop (kept for the next pause); playing, all of it. */
  const shownCrop = () => (paused && picker.hidden ? crop : WHOLE)

  /** `c`'s shape on the stage, in stitch widths (pixels: square pixels). */
  const shapeOf = (c: Crop) => {
    if (res === 'pixels') return { w: c.w, h: c.h }
    const { w, h } = sizeAt(c, res)
    return { w, h: h * aspect }
  }

  /** The part shown, as large as the stage lets it be, in the middle: cropping is looking closer. */
  const draw = () => {
    dirty = false
    const frame = shown()
    if (modal.hidden || !frame) return
    const c = shownCrop()
    const W = stage.clientWidth
    const H = stage.clientHeight
    if (!W || !H) return
    const shape = shapeOf(c)
    const fit = Math.min((W - 2 * MARGIN) / shape.w, (H - 2 * MARGIN) / shape.h)
    const box = { x: (W - shape.w * fit) / 2, y: (H - shape.h * fit) / 2, w: shape.w * fit, h: shape.h * fit }
    shownBox = box
    stage.classList.toggle('playing', !paused && !!gb && picker.hidden)
    stage.classList.toggle('cropping', paused && picker.hidden)
    pixelsCanvas.hidden = res !== 'pixels'
    canvas.hidden = res === 'pixels'
    if (res === 'pixels') {
      if (pixelsCanvas.width !== c.w || pixelsCanvas.height !== c.h) {
        pixelsCanvas.width = c.w
        pixelsCanvas.height = c.h
      }
      pixelsCanvas.getContext('2d')!.putImageData(imageOf(frame, c, c.w, c.h).image, 0, 0)
      Object.assign(pixelsCanvas.style, {
        left: `${box.x}px`,
        top: `${box.y}px`,
        width: `${box.w}px`,
        height: `${box.h}px`,
      })
    } else {
      knit ??= new KnitRenderer(canvas)
      const { w, h } = sizeAt(c, res)
      knit.draw(imageOf(frame, c, w, h).image, W, H, box)
    }
    if (paused) showCapture()
  }

  // ---- the crop: pixels trimmed off each side, on sliders; a capture keeps it at the resolution shown ----

  /** What adding would keep, and why the needles would not take it, if they would not. */
  const capture = () => {
    const { w, h } = sizeAt(crop, capRes())
    const why =
      w > MAX_WIDTH
        ? `over the ${MAX_WIDTH} needles: crop narrower, or knit it coarser`
        : h > MAX_HEIGHT
          ? `over ${MAX_HEIGHT} rows: crop shorter`
          : w < MIN_SIZE || h < MIN_SIZE
            ? `under ${MIN_SIZE}: crop less`
            : ''
    return { w, h, why }
  }

  const showCapture = () => {
    const { w, h, why } = capture()
    capFacts.innerHTML = `<b>${w} × ${h}</b> stitches${why ? ` <span class="dim">· ${esc(why)}</span>` : ''}`
    addBtn.disabled = !!why
  }

  type Side = 'top' | 'left' | 'right' | 'bottom'
  /** The screen pixels left at the least, across and down. */
  const MIN_CROP = 8

  /**
   * The grid at the resolution shown: its cells across and down, the fewest a crop keeps, and the
   * sliders' unit in screen pixels (a stitch; Pixels: a pixel, moving a cell at a time).
   */
  const cells = () => {
    const g = gridOf(res)
    const u = res === 'pixels' ? { x: 1, y: 1 } : g
    const across = Math.round(SCREEN_W / g.x)
    const down = Math.round(SCREEN_H / g.y)
    return { g, u, across, down, minX: Math.ceil(MIN_CROP / g.x - 1e-6), minY: Math.ceil(MIN_CROP / g.y - 1e-6) }
  }

  /** What's trimmed off each side, in cells of the grid. */
  const trims = (): Record<Side, number> => {
    const { g, across, down } = cells()
    const x0 = Math.round(crop.x / g.x)
    const y0 = Math.round(crop.y / g.y)
    return {
      top: y0,
      left: x0,
      right: across - x0 - Math.round(crop.w / g.x),
      bottom: down - y0 - Math.round(crop.h / g.y),
    }
  }

  /** The crop from cells trimmed off each side. */
  const fromTrims = (t: Record<Side, number>) => {
    const { g, across, down } = cells()
    return { x: t.left * g.x, y: t.top * g.y, w: (across - t.left - t.right) * g.x, h: (down - t.top - t.bottom) * g.y }
  }

  /** Trim `n` slider units off a side (to the nearest cell), leaving at least the least between it and the opposite one. */
  const setTrim = (side: Side, n: number) => {
    const t = trims()
    const { g, u, across, down, minX, minY } = cells()
    const wide = side === 'left' || side === 'right'
    const other = { top: t.bottom, bottom: t.top, left: t.right, right: t.left }[side]
    const perCell = wide ? g.x / u.x : g.y / u.y
    t[side] = clamp(Math.round((Number(n) || 0) / perCell), 0, (wide ? across - minX : down - minY) - other)
    crop = fromTrims(t)
    fine = { ...crop }
    showCrop()
    draw()
  }

  const isWhole = () => {
    const t = trims()
    return !t.top && !t.left && !t.right && !t.bottom
  }

  /** The sliders, and how much of the screen is kept (in what's shown: stitches, or pixels). */
  const showCrop = () => {
    const { g, u, across, down, minX, minY } = cells()
    const kept = { w: Math.round(crop.w / u.x), h: Math.round(crop.h / u.y) }
    cropSize.textContent = isWhole()
      ? 'the whole screen'
      : `${kept.w} × ${kept.h} ${res === 'pixels' ? 'pixels' : 'stitches'}`
    const t = trims()
    for (const el of cropPane.querySelectorAll<HTMLInputElement>('input[data-side]')) {
      const side = el.dataset.side as Side
      const wide = side === 'left' || side === 'right'
      const other = { top: t.bottom, bottom: t.top, left: t.right, right: t.left }[side]
      const perCell = Math.round(wide ? g.x / u.x : g.y / u.y)
      el.min = '0'
      el.step = String(perCell)
      el.max = String(((wide ? across - minX : down - minY) - other) * perCell)
      if (document.activeElement !== el || el.type === 'range') el.value = String(t[side] * perCell)
    }
  }

  cropPane.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement
    if (el.dataset.side) setTrim(el.dataset.side as Side, Number(el.value))
  })
  const wholeCrop = () => {
    crop = { ...WHOLE }
    fine = { ...WHOLE }
    showCrop()
    draw()
  }
  modal.querySelector('#playCropWholeBtn')!.addEventListener('click', wholeCrop)

  /** The crop from `fine`: inside the screen, at least MIN_CROP a side, on the grid shown. */
  const setFine = (f: Crop) => {
    const w = clamp(f.w, MIN_CROP, SCREEN_W)
    const h = clamp(f.h, MIN_CROP, SCREEN_H)
    fine = { x: clamp(f.x, 0, SCREEN_W - w), y: clamp(f.y, 0, SCREEN_H - h), w, h }
    const { g, across, down, minX, minY } = cells()
    const x0 = clamp(Math.round(fine.x / g.x), 0, across - minX)
    const y0 = clamp(Math.round(fine.y / g.y), 0, down - minY)
    const x1 = clamp(Math.round((fine.x + fine.w) / g.x), x0 + minX, across)
    const y1 = clamp(Math.round((fine.y + fine.h) / g.y), y0 + minY, down)
    crop = { x: x0 * g.x, y: y0 * g.y, w: (x1 - x0) * g.x, h: (y1 - y0) * g.y }
    showCrop()
    draw()
  }

  /** A point of the stage (client pixels) in pixels of the screen, over the part shown. */
  const toPixel = (cx: number, cy: number) => {
    const r = stage.getBoundingClientRect()
    return {
      x: fine.x + ((cx - r.left - shownBox.x) / shownBox.w) * fine.w,
      y: fine.y + ((cy - r.top - shownBox.y) / shownBox.h) * fine.h,
    }
  }

  // paused: the wheel or a pinch crops closer or wider about the pixel under the pointer (as a zoom:
  // the part kept is shown as large as it goes), a drag moves the crop, a double click: all of it
  stage.addEventListener(
    'wheel',
    (e) => {
      if (!paused || !picker.hidden || !gb) return
      e.preventDefault()
      const delta = e.deltaY * (e.deltaMode === 1 ? 33 : 1)
      const k = Math.exp(delta * 0.002)
      const p = toPixel(e.clientX, e.clientY)
      // as wide as tall as before, in the screen's pixels; the pixel under the pointer stays put
      const w = clamp(fine.w * k, MIN_CROP, SCREEN_W)
      const h = clamp(fine.h * k, MIN_CROP, SCREEN_H)
      const kx = w / fine.w
      const ky = h / fine.h
      setFine({ x: p.x - (p.x - fine.x) * kx, y: p.y - (p.y - fine.y) * ky, w, h })
    },
    { passive: false },
  )
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !paused || !picker.hidden || !gb) return
    e.preventDefault()
    const from = { ...fine }
    const per = { x: fine.w / shownBox.w, y: fine.h / shownBox.h }
    const x0 = e.clientX
    const y0 = e.clientY
    stage.setPointerCapture(e.pointerId)
    stage.classList.add('panning')
    const onMove = (m: PointerEvent) =>
      setFine({ ...from, x: from.x - (m.clientX - x0) * per.x, y: from.y - (m.clientY - y0) * per.y })
    const end = () => {
      stage.removeEventListener('pointermove', onMove)
      stage.classList.remove('panning')
    }
    stage.addEventListener('pointermove', onMove)
    stage.addEventListener('pointerup', end, { once: true })
    stage.addEventListener('pointercancel', end, { once: true })
  })
  stage.addEventListener('dblclick', () => {
    if (paused && picker.hidden && gb) wholeCrop()
  })

  /** A frame of the game: kept, unless the screen is as it was. */
  const keepFrame = (shades: Uint8Array) => {
    const last = frames[frames.length - 1]
    if (last?.every((s, i) => s === shades[i])) return
    const buf = frames.length < HISTORY ? new Uint8Array(shades.length) : frames.shift()!
    buf.set(shades)
    frames.push(buf)
    dirty = true
  }

  // ---- the bar and the scrubber ----

  const showState = () => {
    // over the games, the bar has only what matters there: the palette (the covers are in it)
    const game = !!gb && picker.hidden
    closeBtn.title = game ? 'Back to the games (Esc)' : 'Back (Esc)'
    // the stitch: only knitted (not over the games, not showing the pixels as they are)
    stitchEl.hidden = !game || res === 'pixels'
    for (const el of [titleEl, resEl, soundBtn, keysBtn.parentElement!, fullBtn, pauseBtn]) el.hidden = !game
    titleEl.textContent = title
    resEl.innerHTML = RESES.map((r) => {
      const w = stitchesAcross(r)
      const label = r === 'pixels' ? 'Pixels' : `${w}×${rowsAt(WHOLE, w, r)}`
      return `<button data-res="${r}"${r === res ? ' class="selected"' : ''} title="${esc(RES_INFO[r])}">${label}</button>`
    }).join('')
    soundBtn.innerHTML = sound ? '<i class="las la-volume-up"></i>' : '<i class="las la-volume-mute"></i>'
    soundBtn.classList.toggle('off', !sound)
    pauseBtn.innerHTML = paused ? '<i class="las la-play"></i> Play' : '<i class="las la-pause"></i> Capture'
    pauseBtn.title = paused
      ? 'Play on (Space)'
      : 'Pause to capture the frame: crop it, size it, add it to the library (Space)'
    pauseBtn.disabled = !gb || !picker.hidden
    dialog.classList.toggle('paused', paused || !picker.hidden || !gb)
    const full = document.fullscreenElement === dialog
    fullBtn.innerHTML = `<i class="las la-${full ? 'compress' : 'expand'}"></i>`
    fullBtn.title = full ? 'Leave full screen (F)' : 'Full screen (F)'
    // the timeline and the capture are the game's: not over the games
    scrub.hidden = !paused || !frames.length || !picker.hidden
    cropPane.hidden = scrub.hidden
    if (!scrub.hidden) {
      scrubRange.max = String(frames.length - 1)
      scrubRange.value = String(at)
      scrubRange.style.setProperty('--p', `${frames.length > 1 ? (at / (frames.length - 1)) * 100 : 100}%`)
      scrubTime.textContent = `frame ${at + 1} of ${frames.length}`
    }
  }

  let noteTimer = 0
  const note = (text: string) => {
    noteEl.textContent = text
    clearTimeout(noteTimer)
    noteTimer = window.setTimeout(() => (noteEl.textContent = ''), 4000)
  }

  const setPaused = (p: boolean) => {
    if (!gb || p === paused) return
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
      (g) => `<div class="game bundled">
        <button class="play" data-id="${esc(g.id)}" title="Play ${esc(g.title)}">
          <canvas width="${SCREEN_W}" height="${SCREEN_H}"></canvas>
          <b>${esc(g.title)}</b>
          <span class="by">${esc(g.author)} · ${esc(g.kind)}</span>
        </button>
        ${g.credits ? `<span class="credits">${esc(g.credits)}</span>` : ''}
        <span class="links"><a href="${licenseUrl(g)}" target="_blank" rel="noopener">${esc(g.license)}</a> · <a href="${esc(g.source)}" target="_blank" rel="noopener">Source</a></span>
      </div>`,
    ).join('')
    gamesEl.querySelectorAll<HTMLCanvasElement>('.game.bundled canvas').forEach(async (c, i) => {
      const shades = await coverOf(GAMES[i]).catch(() => null)
      if (shades) paintCover(c, shades)
    })
    renderYours()
  }

  /** Shades (0 lightest) on a card's canvas, in the yarns. */
  /** A cover: the screen's pixels as they are, in the yarns. */
  const paintCover = (c: HTMLCanvasElement, shades: Uint8Array) => {
    c.getContext('2d')!.putImageData(imageOf(shades, WHOLE, SCREEN_W, SCREEN_H).image, 0, 0)
  }

  /** Your games' covers, as last listed. */
  const yourCovers = new Map<string, Uint8Array>()

  /** The covers in other yarns, on the cards as they are: nothing rebuilt, nothing moves. */
  const repaintCovers = () => {
    gamesEl.querySelectorAll<HTMLCanvasElement>('.game.bundled canvas').forEach((c, i) => {
      coverOf(GAMES[i]).then(
        (shades) => paintCover(c, shades),
        () => {},
      )
    })
    for (const [id, cover] of yourCovers) {
      const c = gamesEl.querySelector<HTMLCanvasElement>(`[data-rom="${id}"] canvas`)
      if (c) paintCover(c, cover)
    }
  }

  /** Your games, kept in the browser: after the card that opens one, newest first. */
  const renderYours = async () => {
    const roms = await listRoms().catch(() => [] as SavedRom[])
    gamesEl.querySelectorAll('.game.yours').forEach((el) => el.remove())
    const ownCard = gamesEl.querySelector('.game.own')
    if (!ownCard) return
    ownCard.insertAdjacentHTML(
      'afterend',
      roms
        .map(
          (r) => `<div class="game yours" data-rom="${r.id}">
        <button class="play" data-saved="${r.id}" title="Play ${esc(r.title)}">
          <canvas width="${SCREEN_W}" height="${SCREEN_H}"></canvas>
          <b>${esc(r.title)}</b>
          <span class="by">Yours · kept in this browser</span>
        </button>
        <span class="links"><button class="link" data-forget="${r.id}" title="Take it off this list">Forget</button></span>
      </div>`,
        )
        .join(''),
    )
    yourCovers.clear()
    for (const r of roms) {
      const c = gamesEl.querySelector<HTMLCanvasElement>(`[data-rom="${r.id}"] canvas`)
      if (r.cover) yourCovers.set(r.id, r.cover)
      if (c && r.cover) paintCover(c, r.cover)
    }
  }

  /** The game of your own playing: its last frame becomes its cover. */
  const keepCover = () => {
    const frame = frames[frames.length - 1]
    if (own && frame) setCover(own.id, frame.slice()).catch(() => {})
  }

  /** The game ends (nothing of it is kept but your own game's cover); one still loading won't start. */
  const quit = () => {
    loads++
    keepCover()
    gb?.destroy()
    gb = null
    own = null
    title = ''
    paused = false
    frames.length = 0
    pressed.clear()
    releaseAll()
    audio?.suspend()
  }

  /** The games: the one playing ends. */
  const showGames = () => {
    quit()
    picker.hidden = false
    renderPicker()
    showState()
  }

  // the game is a level under the games, with a step of its own in the browser's history (the same
  // address, marked in its state): the browser's Back leaves it for the games, too
  const inGameStep = () => history.state?.playGame === true
  const enterGame = () => {
    if (!inGameStep()) history.pushState({ playGame: true }, '')
  }
  const leaveGame = () => {
    showGames()
    if (inGameStep()) history.back()
  }

  gamesEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button.play')
    const forget = (e.target as HTMLElement).closest<HTMLElement>('[data-forget]')?.dataset.forget
    if (forget) {
      deleteRom(forget).then(renderYours, () => {})
      return
    }
    if (b?.dataset.own !== undefined) return romFile.click()
    if (b?.dataset.saved) {
      getRom(b.dataset.saved).then((r) => r && load(r))
      return
    }
    const g = b && GAMES.find((x) => x.id === b.dataset.id)
    if (g) load(g)
  })

  // ---- the game ----

  /** Loads asked for: when several overlap, the last one asked wins. */
  let loads = 0

  /** Start a game: one of the bundled ones, a file of your own, or one of yours kept. */
  const load = async (from: BundledGame | File | SavedRom) => {
    // made on a click, so it may play
    audio ??= new AudioContext()
    const ticket = ++loads
    try {
      const read =
        from instanceof File
          ? from.arrayBuffer()
          : 'data' in from
            ? Promise.resolve(from.data)
            : fetch(romUrl(from)).then((r) => {
                if (!r.ok) throw new Error(`${from.title} could not be loaded`)
                return r.arrayBuffer()
              })
      const [rom] = await Promise.all([read, GameBoy.ready()])
      if (ticket !== loads) return
      keepCover()
      // in one go, nothing between: the game playing ends as the new one starts
      gb = null
      pressed.clear()
      frames.length = 0
      gb = GameBoy.start(rom, audio, keepFrame)
      gb.muted = !sound
      title = from instanceof File ? romTitle(new Uint8Array(rom)) || from.name.replace(/\.[^.]*$/, '') : from.title
      own = 'data' in from ? from : null
      // a file of your own started: kept, to play again from the list (a game kept once)
      if (from instanceof File) {
        const t = title
        saveRom(rom.slice(0), t).then(
          (r) => {
            if (ticket === loads) own = r
          },
          () => {},
        )
      } else if (own) saveRom(own.data, own.title).catch(() => {})
      picker.hidden = true
      enterGame()
      frames.length = 0
      crop = { ...WHOLE }
      fine = { ...WHOLE }
      showCrop()
      paused = false
      releaseAll()
      audio.resume()
      lastTime = 0
      note('')
    } catch (e) {
      // not a game: the one that was playing has ended too
      if (!gb) leaveGame()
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
    // Escape closes the menus, then goes back a level (app.ts)
    if (e.key === 'Escape' && (!paletteMenu.hidden || !keysPane.hidden)) {
      e.stopPropagation()
      togglePaletteMenu(false)
      toggleKeys(false)
      return
    }
    // over the games, the keys are the page's (Enter and Space press a card)
    if (!picker.hidden) return
    // the crop's sliders and numbers keep their keys
    if ((e.target as HTMLElement).closest('#playCapture input')) return
    if ((e.target as HTMLElement).matches('input:not([type=range]), textarea, select')) return
    if (paused && e.key === 'Enter') {
      e.preventDefault()
      save()
      return
    }
    if (e.code === 'Space') {
      e.preventDefault()
      if (!e.repeat) setPaused(!paused)
      return
    }
    if (e.code === 'KeyF') {
      e.preventDefault()
      if (!e.repeat) toggleFull()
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
    // the crop onto the new resolution's grid
    setFine(fine)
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
  closeBtn.addEventListener('click', () => back())
  addBtn.addEventListener('click', save)
  // full screen: the game alone while it plays; paused, the bar and the timeline are back
  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    else dialog.requestFullscreen().catch(() => note('Full screen is not allowed here'))
  }
  fullBtn.addEventListener('click', toggleFull)
  document.addEventListener('fullscreenchange', () => {
    dialog.classList.toggle('full', document.fullscreenElement === dialog)
    showState()
  })
  scrubRange.addEventListener('input', () => stepTo(Number(scrubRange.value)))
  // buttons don't keep the focus: Space and Enter are the game's
  modal.addEventListener('mousedown', (e) => {
    if ((e.target as HTMLElement).closest('button')) e.preventDefault()
  })
  const resized = new ResizeObserver(draw)
  resized.observe(stage)

  /** Open: always on the games. */
  const open = () => {
    modal.hidden = false
    readYarns()
    showPalette()
    showCrop()
    showGames()
    lastTime = 0
    raf = requestAnimationFrame(loop)
  }

  /** One level back: from the game to the games, from the games out of the view. */
  const back = () => {
    if (picker.hidden) leaveGame()
    else close()
  }

  /** The browser went Back from the game: the games (Forward to it finds it ended: them, still). */
  const historyMoved = () => {
    if (!modal.hidden && picker.hidden && !inGameStep()) showGames()
  }

  const close = () => {
    if (modal.hidden) return
    quit()
    if (document.fullscreenElement === dialog) document.exitFullscreen().catch(() => {})
    togglePaletteMenu(false)
    toggleKeys(false)
    cancelAnimationFrame(raf)
    modal.hidden = true
    host.closed()
  }

  /** The pattern on the canvas changed (it loads after this view may have opened): its yarns again. */
  const yarnsChanged = () => {
    if (modal.hidden) return
    readYarns()
    showPalette()
    if (!picker.hidden) renderPicker()
    draw()
  }

  return {
    open,
    close,
    back,
    historyMoved,
    yarnsChanged,
    get isOpen() {
      return !modal.hidden
    },
  }
}
