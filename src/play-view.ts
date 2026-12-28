// The Game Boy view (experimental): a game played knitted in the yarns of the pattern on the canvas,
// lightest shade in the lightest yarn, every pixel kept: stitches are taller than wide, so a pixel
// is `aspect` stitches across (3 per 2 pixels at 1.5) and a row a row. The last distinct frames are
// kept (a still screen is one): pause, step back through them, crop (by the wheel, playing too, or on sliders; the part kept
// is shown as large as it goes), and add the frame to the library at the resolution shown.
// Games of your own are kept in the browser, to play again from the games list.
import { GameBoy, romTitle, SCREEN_H, SCREEN_W, type Button } from './gb.ts'
import { type BundledGame, coverUrl, GAMES, licenseUrl, romUrl } from './gb-games.ts'
import { bareName, droppedFiles, gamesAmong, isZip } from './gb-files.ts'
import { createCoverMaker } from './gb-cover-maker.ts'
import { addRom, deleteRom, getRom, listRoms, type SavedRom, saveRom, setCover, setMadeCover } from './gb-roms.ts'
import { mountHoverMenu } from './hover-menu.ts'
import { arrowTo, reveal } from './menu-keys.ts'
import { mountPaletteMenu } from './palette-menu.ts'
import { byLightness, catalogSets, findPalette, namedPalettes, type Palette, type PaletteGroup } from './palettes.ts'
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
  /** The yarns you have: sets of them are palettes. */
  catalog(): string[]
  closed(): void
}

/** Distinct frames kept for stepping back: 3 seconds when every one moves, longer when some don't. */
const HISTORY = 180
const FPS = 60
const MARGIN = 24
const WHOLE: Crop = { x: 0, y: 0, w: SCREEN_W, h: SCREEN_H }
/** The canvas pattern's yarns, as a palette. */
const YOUR_YARNS = 'yarns'
const PALETTE_KEY = 'pixinit.play.palette'
const RES_KEY = 'pixinit.play.res'
const SOUND_KEY = 'pixinit.play.sound'

/**
 * How many stitches the screen is knitted in. Exact: 3 across and 2 rows for every pixel, square at a
 * stitch ratio of 1.5 (only there). Every: a row a pixel, `aspect` stitches across. Half: half of
 * that. Original: a stitch a pixel (taller than the screen, as stitches are).
 */
type Res = 'exact' | 'every' | 'half' | 'original'
const RESES: Res[] = ['exact', 'every', 'half', 'original']
const EXACT = { across: 3, down: 2 }
const RES_INFO: Record<Res, { name: string; hint: string }> = {
  exact: { name: 'Exact', hint: 'Every pixel the same: 3 stitches across, 2 rows' },
  every: { name: 'Fine', hint: 'A row a pixel, as wide as the screen' },
  half: { name: 'Coarse', hint: 'Half the stitches of Fine' },
  original: { name: 'Tall', hint: 'A stitch a pixel: taller than the screen' },
}
/** The pointer still for this long over a game playing: hidden. */
const IDLE_MS = 500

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
  const keysBtn = modal.querySelector<HTMLButtonElement>('#playKeysBtn')!
  const keysPane = modal.querySelector<HTMLElement>('#playKeys')!
  const titleEl = modal.querySelector<HTMLElement>('#playTitle')!
  const noteEl = modal.querySelector<HTMLElement>('#playNote')!
  const resEl = modal.querySelector<HTMLElement>('#playRes')!
  const stitchEl = modal.querySelector<HTMLElement>('#playStitch')!
  mountStitchMenu(stitchEl)
  const soundBtn = modal.querySelector<HTMLButtonElement>('#playSoundBtn')!
  const romFile = modal.querySelector<HTMLInputElement>('#playRomFile')!
  const romFolder = modal.querySelector<HTMLInputElement>('#playRomFolder')!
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

  /** What the 4 shades can be knitted in: the canvas pattern's yarns, sets of your catalog's, the named palettes. */
  const palettes = (): PaletteGroup[] => {
    const yours = byLightness(host.yarns().threads.slice(0, SLOTS))
    return [
      { title: 'Your pattern', items: [{ id: YOUR_YARNS, name: 'Your yarns', colors: yours }] },
      { title: 'Your catalog', items: catalogSets(host.catalog(), SLOTS) },
      { title: 'Palettes', items: namedPalettes(SLOTS) },
    ].filter((g) => g.items.length)
  }
  /** The palette under the pointer in the menu, instead of the one kept. */
  let previewed: Palette | null = null
  /** Exact is only square at its own stitch ratio. */
  const reses = () => RESES.filter((r) => r !== 'exact' || Math.abs(aspect - EXACT.across / EXACT.down) < 1e-6)
  /** The one kept; Fine, if none is or it isn't for this stitch ratio. */
  const keptRes = (): Res => reses().find((r) => r === localStorage.getItem(RES_KEY)) ?? 'every'
  /** The resolution shown: the one kept, or one only looked at in the menu. */
  let res = keptRes()
  let sound = localStorage.getItem(SOUND_KEY) !== 'off'

  /** The shades' yarns: the palette's (your yarns: the canvas pattern's), the lightest for the lightest. */
  const readYarns = () => {
    threads = [...(previewed ?? findPalette(palettes(), localStorage.getItem(PALETTE_KEY))).colors]
    aspect = host.yarns().aspect
    slotOf = threads
      .slice(0, SLOTS)
      .map((t, slot) => ({ slot, L: hexToOklch(t).L }))
      .sort((p, q) => q.L - p.L)
      .map((s) => s.slot)
  }

  const toggleKeys = (open = keysPane.hidden) => {
    keysPane.hidden = !open
    keysBtn.classList.toggle('open', open)
  }
  keysBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    toggleKeys()
  })
  keysPane.addEventListener('click', (e) => e.stopPropagation())
  document.addEventListener('click', () => toggleKeys(false))

  /** The game and the covers in the palette kept, or one only looked at. */
  const showPalette = (p: Palette | null) => {
    previewed = p
    readYarns()
    if (!picker.hidden) repaintCovers()
    draw()
  }

  const paletteMenu = mountPaletteMenu(
    modal.querySelector<HTMLElement>('#playPalette')!,
    'What the 4 shades are knitted in (a captured frame keeps them as its yarns)',
    {
      groups: palettes,
      kept: () => localStorage.getItem(PALETTE_KEY),
      opening: () => toggleKeys(false),
      preview: showPalette,
      keep: (p) => {
        localStorage.setItem(PALETTE_KEY, p.id)
        showPalette(null)
      },
    },
  )

  const showRes = (r: Res) => {
    res = r
    // the crop onto its grid
    setFine(fine)
  }
  const resLabel = (r: Res) => {
    const w = stitchesAcross(r)
    return `${RES_INFO[r].name} <span class="dim">${w}×${rowsAt(WHOLE, w, r)}</span>`
  }
  const resMenu = mountHoverMenu(resEl, 'How many stitches the screen is knitted in', {
    button: () => `<span class="label">${resLabel(keptRes())}</span>`,
    groups: () => [{ items: reses().map((r) => ({ id: r, html: resLabel(r), hint: RES_INFO[r].hint })) }],
    kept: keptRes,
    opening: () => toggleKeys(false),
    preview: (id) => showRes(id as Res),
    keep: (id) => {
      localStorage.setItem(RES_KEY, id)
      showRes(id as Res)
    },
  })

  /** `c` of a frame as `w` x `h` stitches, as an image in the yarns. */
  const imageOf = (shades: Uint8Array, c: Crop, w: number, h: number) => {
    const cells = sampleFrame(shades, SCREEN_W, c, w, h)
    for (let i = 0; i < cells.length; i++) cells[i] = slotOf[cells[i]]
    const image = new ImageData(w, h)
    toRgba(cells, threads, image.data)
    return { cells, image }
  }

  const shown = () => (frames.length ? (paused ? frames[at] : frames[frames.length - 1]) : null)

  /** Stitches across the whole screen is knitted in, at a resolution. */
  const stitchesAcross = (r: Res) => {
    if (r === 'exact') return SCREEN_W * EXACT.across
    if (r === 'original') return SCREEN_W
    const every = losslessWidth(SCREEN_W, aspect)
    return r === 'half' ? Math.round(every / 2) : every
  }

  /** Rows for `c` at `w` stitches across: the screen's shape, or (Tall) a row a pixel. */
  const rowsAt = (c: Crop, w: number, r: Res) => (r === 'original' ? rowsPixelForPixel(c, w) : rowsFor(c, w, aspect))

  /**
   * The grid a crop keeps to at a resolution, in screen pixels: a stitch of the whole screen at
   * it, so a cropped stitch is the same stitch as uncropped (at 240×144 a stitch is 2/3 of a
   * pixel wide).
   */
  const gridOf = (r: Res): { x: number; y: number } => {
    const w = stitchesAcross(r)
    return { x: SCREEN_W / w, y: SCREEN_H / rowsAt(WHOLE, w, r) }
  }

  /** `c` (on the grid) as stitches at a resolution: across and down. */
  const sizeAt = (c: Crop, r: Res) => {
    const g = gridOf(r)
    return { w: Math.max(1, Math.round(c.w / g.x)), h: Math.max(1, Math.round(c.h / g.y)) }
  }

  /** What the stage shows of a game, playing or paused: the crop. */
  const shownCrop = () => (picker.hidden ? crop : WHOLE)

  /** `c`'s shape on the stage, in stitch widths. */
  const shapeOf = (c: Crop) => {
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
    stage.classList.toggle('cropping', !!gb && picker.hidden)
    knit ??= new KnitRenderer(canvas)
    const { w, h } = sizeAt(c, res)
    knit.draw(imageOf(frame, c, w, h).image, W, H, box)
    if (paused) showCapture()
  }

  // ---- the crop: pixels trimmed off each side, on sliders; a capture keeps it at the resolution shown ----

  /** What adding would keep, and why the needles would not take it, if they would not. */
  const capture = () => {
    const { w, h } = sizeAt(crop, res)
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

  /** The grid at the resolution shown (a cell is a stitch): its cells across and down, the fewest a crop keeps. */
  const cells = () => {
    const g = gridOf(res)
    const across = Math.round(SCREEN_W / g.x)
    const down = Math.round(SCREEN_H / g.y)
    return { g, across, down, minX: Math.ceil(MIN_CROP / g.x - 1e-6), minY: Math.ceil(MIN_CROP / g.y - 1e-6) }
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

  /** Trim `n` cells off a side, leaving at least the least between it and the opposite one. */
  const setTrim = (side: Side, n: number) => {
    const t = trims()
    const { across, down, minX, minY } = cells()
    const wide = side === 'left' || side === 'right'
    const other = { top: t.bottom, bottom: t.top, left: t.right, right: t.left }[side]
    t[side] = clamp(Math.round(Number(n) || 0), 0, (wide ? across - minX : down - minY) - other)
    crop = fromTrims(t)
    fine = { ...crop }
    showCrop()
    draw()
  }

  const isWhole = () => {
    const t = trims()
    return !t.top && !t.left && !t.right && !t.bottom
  }

  /** The sliders, and how much of the screen is kept (in stitches). */
  const showCrop = () => {
    const { across, down, minX, minY } = cells()
    const kept = sizeAt(crop, res)
    cropSize.textContent = isWhole() ? 'the whole screen' : `${kept.w} × ${kept.h} stitches`
    const t = trims()
    for (const el of cropPane.querySelectorAll<HTMLInputElement>('input[data-side]')) {
      const side = el.dataset.side as Side
      const wide = side === 'left' || side === 'right'
      const other = { top: t.bottom, bottom: t.top, left: t.right, right: t.left }[side]
      el.min = '0'
      el.step = '1'
      el.max = String((wide ? across - minX : down - minY) - other)
      if (document.activeElement !== el || el.type === 'range') el.value = String(t[side])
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

  // playing or paused: the wheel or a pinch crops closer or wider about the pixel under the pointer (as a zoom:
  // the part kept is shown as large as it goes), a drag moves the crop, a double click: all of it
  stage.addEventListener(
    'wheel',
    (e) => {
      if (!picker.hidden || !gb) return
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
    if (e.button !== 0 || !picker.hidden || !gb) return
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
    if (picker.hidden && gb) wholeCrop()
  })

  // playing, a pointer left still is out of the way; moved, it's back
  let idleTimer = 0
  const wakePointer = () => {
    stage.classList.remove('idle')
    clearTimeout(idleTimer)
    idleTimer = window.setTimeout(() => stage.classList.add('idle'), IDLE_MS)
  }
  stage.addEventListener('pointermove', (e) => {
    // not the moves a browser makes up when what's under the pointer changes
    if (e.movementX || e.movementY) wakePointer()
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
    closeBtn.title = game ? `Back to the games${paused ? '' : ' (Esc)'}` : 'Back (Esc)'
    for (const el of [titleEl, resEl, stitchEl, soundBtn, keysBtn.parentElement!, fullBtn, pauseBtn]) el.hidden = !game
    titleEl.textContent = title
    soundBtn.innerHTML = sound ? '<i class="las la-volume-up"></i>' : '<i class="las la-volume-mute"></i>'
    soundBtn.classList.toggle('off', !sound)
    pauseBtn.innerHTML = paused ? '<i class="las la-play"></i> Play' : '<i class="las la-pause"></i> Capture'
    pauseBtn.title = paused
      ? 'Play on (Space or Esc)'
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
    wakePointer()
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

  /** The game lit on the grid, by its card's key: the last one played, or gone to with the arrows or the pointer. */
  let current = GAMES[0].id
  const cards = () => [...gamesEl.querySelectorAll<HTMLElement>('.game')]
  const lightGame = (scroll = false) => {
    const all = cards()
    const i = all.findIndex((c) => c.dataset.key === current)
    all.forEach((c, k) => c.classList.toggle('active', k === i))
    if (scroll && i >= 0) reveal(all, i, picker)
  }
  gamesEl.addEventListener('mousemove', (e) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>('.game')?.dataset.key
    // moved, not scrolled under a still pointer
    if (!key || key === current || !(e.movementX || e.movementY)) return
    current = key
    lightGame()
  })
  /** The arrows go over the games, Enter plays the one lit. */
  const pickerKey = (e: KeyboardEvent) => {
    const all = cards()
    const at = all.findIndex((c) => c.dataset.key === current)
    if (e.key.startsWith('Arrow')) {
      e.preventDefault()
      current = all[arrowTo(all, at, e.key)].dataset.key!
      lightGame(true)
    } else if (e.key === 'Enter' && !e.repeat && !(e.target as HTMLElement).closest('a, button')) {
      e.preventDefault()
      all[at]?.querySelector<HTMLElement>('button.play')?.click()
    }
  }

  /** The cards: the cover in your yarns, what the game is, its credits, license and source. */
  const renderPicker = () => {
    gamesEl.innerHTML = `<div class="game own" data-key="own">
        <button class="play" data-own title="Game Boy games of your own: one plays, several are added to the list">
          <span class="pic"><i class="las la-file"></i></span>
          <b>Your own games</b>
          <span class="by">Open .gb, .gbc or .zip files, or drop them here, or a folder</span>
        </button>
        <span class="links"><button class="link" data-folder title="Add every game in a folder, and in the folders and zips inside it">Choose a folder</button></span>
      </div>`
    gamesEl.innerHTML += GAMES.map(
      (g) => `<div class="game bundled" data-key="${esc(g.id)}">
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
    lightGame(true)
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

  /** Covers are made some at a time, leaving at least half the processor alone. */
  const coverMakers = Array.from({ length: clamp(Math.floor((navigator.hardwareConcurrency || 2) / 2), 1, 4) }, () =>
    createCoverMaker(),
  )
  let making = false
  /** Covers for your games without one: their title screens, in the order listed, while the games are shown. */
  const makeCovers = async () => {
    if (making) return
    making = true
    try {
      const without = async () => (await listRoms()).filter((r) => !r.cover && !r.noCover)
      for (let some = await without(); some.length; some = await without()) {
        const next = some.values()
        const work = async (maker: (typeof coverMakers)[number]) => {
          // each takes the next one left
          for (const r of next) {
            if (modal.hidden || picker.hidden) return
            const cover = await maker.make(r.data)
            await setMadeCover(r.id, cover)
            const pic = gamesEl.querySelector(`[data-rom="${r.id}"] .pic`)
            if (!cover || !pic) continue
            const c = document.createElement('canvas')
            c.width = SCREEN_W
            c.height = SCREEN_H
            yourCovers.set(r.id, cover)
            paintCover(c, cover)
            pic.replaceWith(c)
          }
        }
        await Promise.all(coverMakers.map(work))
        if (modal.hidden || picker.hidden) return
      }
    } catch {
      // the games couldn't be read, or the emulator loaded: they stay without, until the list is shown again
    } finally {
      making = false
      for (const maker of coverMakers) maker.stop()
    }
  }

  /** Your games, kept in the browser: after the card that opens one, newest first. */
  const renderYours = async () => {
    // the cover of the game just left, first
    await savingCover
    const roms = await listRoms().catch(() => [] as SavedRom[])
    gamesEl.querySelectorAll('.game.yours').forEach((el) => el.remove())
    const ownCard = gamesEl.querySelector('.game.own')
    if (!ownCard) return
    ownCard.insertAdjacentHTML(
      'afterend',
      roms
        .map(
          (r) => `<div class="game yours" data-rom="${r.id}" data-key="${r.id}">
        <button class="play" data-saved="${r.id}" title="Play ${esc(r.title)}">
          ${r.cover ? `<canvas width="${SCREEN_W}" height="${SCREEN_H}"></canvas>` : '<span class="pic"><i class="las la-gamepad"></i></span>'}
          <b>${esc(r.title)}</b>
          <span class="by">Yours · ${r.played ? 'kept in this browser' : 'not played yet'}</span>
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
    lightGame(true)
    makeCovers()
  }

  let savingCover: Promise<void> = Promise.resolve()
  /** The game of your own playing: its last frame becomes its cover. */
  const keepCover = () => {
    const frame = frames[frames.length - 1]
    if (own && frame) savingCover = setCover(own.id, frame.slice()).catch(() => {})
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
    if ((e.target as HTMLElement).closest('[data-folder]')) return romFolder.click()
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
            ? new Response(from.data).arrayBuffer()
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
      title = from instanceof File ? romTitle(new Uint8Array(rom)) || bareName(from.name) : from.title
      own = 'data' in from ? from : null
      if (!(from instanceof File)) current = from.id
      // a file of your own started: kept, to play again from the list (a game kept once)
      if (from instanceof File) {
        const t = title
        saveRom(rom.slice(0), t).then(
          (r) => {
            if (ticket !== loads) return
            own = r
            current = r.id
          },
          () => {},
        )
      } else if (own) saveRom(rom.slice(0), own.title).catch(() => {})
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
      wakePointer()
      note('')
    } catch (e) {
      // not a game: the one that was playing has ended too
      if (!gb) leaveGame()
      note(e instanceof Error ? e.message : String(e))
    }
    showState()
  }

  /** Keep every game among `files`, to play from the list: by their file names, which tell versions apart. */
  const addGames = async (files: File[], among = gamesAmong(files)) => {
    const { games, badZips } = await among
    const unread = badZips ? `${badZips} ${badZips === 1 ? 'zip' : 'zips'} could not be read` : ''
    if (!games.length) return note(unread || 'No .gb or .gbc games there')
    let added = 0
    let had = 0
    let failed = 0
    const news = new Set<string>()
    for (const [i, f] of games.entries()) {
      if (i % 10 === 0) note(`Adding games: ${i} of ${games.length}`)
      try {
        const r = await addRom(await f.read(), bareName(f.name))
        if (r.added) {
          added++
          news.add(r.id)
        } else had++
      } catch {
        failed++
      }
    }
    const parts = [`${added} ${added === 1 ? 'game' : 'games'} added`]
    if (had) parts.push(`${had} already here`)
    if (failed) parts.push(`${failed} could not be kept`)
    if (unread) parts.push(unread)
    note(parts.join(' · '))
    if (modal.hidden || picker.hidden) return
    await renderYours()
    // the first of the new ones lit
    const first = cards().find((c) => news.has(c.dataset.key!))
    if (!first) return
    current = first.dataset.key!
    lightGame(true)
  }

  /** One game plays, in a zip too; several are added to the list. */
  const openFiles = async (files: File[]) => {
    const [file] = files
    if (!file) return
    if (files.length === 1 && !isZip(file)) return load(file)
    const among = gamesAmong(files)
    const { games, badZips } = await among
    if (files.length > 1 || games.length !== 1 || badZips) return addGames(files, among)
    try {
      load(new File([await games[0].read()], games[0].name))
    } catch (e) {
      note(e instanceof Error ? e.message : String(e))
    }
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
    // Escape closes the controls, then goes back a level (app.ts)
    if (e.key === 'Escape' && !keysPane.hidden) {
      e.stopPropagation()
      toggleKeys(false)
      return
    }
    if (!picker.hidden) return pickerKey(e)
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

  const toggleSound = () => {
    sound = !sound
    localStorage.setItem(SOUND_KEY, sound ? 'on' : 'off')
    if (gb) gb.muted = !sound
    showState()
  }
  soundBtn.addEventListener('click', toggleSound)
  romFile.addEventListener('change', () => {
    const files = [...(romFile.files ?? [])]
    romFile.value = ''
    openFiles(files)
  })
  romFolder.addEventListener('change', () => {
    const files = [...(romFolder.files ?? [])]
    romFolder.value = ''
    addGames(files)
  })
  stage.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
  })
  stage.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    droppedFiles(e.dataTransfer).then(({ files, folder }) => (folder ? addGames(files) : openFiles(files)))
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
    paletteMenu.refresh()
    res = keptRes()
    resMenu.refresh()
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

  /** Escape: capturing, the game plays on; otherwise a level back. */
  const onEscape = () => {
    if (paused && picker.hidden) setPaused(false)
    else back()
  }

  /** The browser went Back from the game: the games (Forward to it finds it ended: them, still). */
  const historyMoved = () => {
    if (!modal.hidden && picker.hidden && !inGameStep()) showGames()
  }

  const close = () => {
    if (modal.hidden) return
    quit()
    if (document.fullscreenElement === dialog) document.exitFullscreen().catch(() => {})
    paletteMenu.close()
    resMenu.close()
    clearTimeout(idleTimer)
    toggleKeys(false)
    cancelAnimationFrame(raf)
    modal.hidden = true
    host.closed()
  }

  /** The pattern on the canvas changed (it loads after this view may have opened): its yarns again. */
  const yarnsChanged = () => {
    if (modal.hidden) return
    readYarns()
    paletteMenu.refresh()
    resMenu.refresh()
    // another stitch ratio: Exact may come or go, and the crop's grid changes
    showRes(keptRes())
    if (!picker.hidden) renderPicker()
    draw()
  }

  return {
    open,
    close,
    onEscape,
    historyMoved,
    yarnsChanged,
    get isOpen() {
      return !modal.hidden
    },
  }
}
