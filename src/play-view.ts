// The Game Boy view (experimental): a game played knitted in the yarns of the pattern on the canvas,
// lightest shade in the lightest yarn, every pixel kept: stitches are taller than wide, so a pixel
// is `aspect` stitches across (3 per 2 pixels at 1.5) and a row a row. The last 3 seconds are kept:
// pause, step back through them, and capture a frame: cropped, sized, into the library.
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
  const captureBtn = modal.querySelector<HTMLButtonElement>('#playCaptureBtn')!
  const closeBtn = modal.querySelector<HTMLButtonElement>('#playCloseBtn')!
  const cropEl = modal.querySelector<HTMLElement>('#playCrop')!
  const capturePane = modal.querySelector<HTMLElement>('#playCapture')!
  const capturePreview = modal.querySelector<HTMLCanvasElement>('#playCapturePreview')!
  const capFacts = modal.querySelector<HTMLElement>('#playCapFacts')!
  const capWidth = modal.querySelector<HTMLInputElement>('#playCapWidth')!
  const capWidthNum = modal.querySelector<HTMLInputElement>('#playCapWidthNum')!
  const everyBtn = modal.querySelector<HTMLButtonElement>('#playCapEveryBtn')!
  const scrub = modal.querySelector<HTMLElement>('#playScrub')!
  const scrubRange = modal.querySelector<HTMLInputElement>('#playScrubRange')!
  const scrubTime = modal.querySelector<HTMLElement>('#playScrubTime')!
  const backBtn = modal.querySelector<HTMLButtonElement>('#playBackBtn')!
  const fwdBtn = modal.querySelector<HTMLButtonElement>('#playFwdBtn')!

  let knit: KnitRenderer | null = null
  let captureKnit: KnitRenderer | null = null
  let audio: AudioContext | null = null
  let gb: GameBoy | null = null
  let title = ''
  /** The bundled game playing (null: none, or a file of your own). */
  let game: BundledGame | null = null
  let paused = false
  let raf = 0
  let lastTime = 0
  let dirty = false

  // capturing: the crop, in pixels of the screen, and the pattern's width (its rows follow)
  let capturing = false
  let crop: Crop = { ...WHOLE }
  let width = MAX_WIDTH
  /** Where the whole frame is drawn on the stage, in CSS pixels. */
  let frameBox = { x: 0, y: 0, w: 0, h: 0 }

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

  /** Draw `image` (`w` x `h` stitches) knitted, fitted in `el`'s box; where it went. */
  const drawFitted = (r: KnitRenderer, el: HTMLElement, image: ImageData, margin: number) => {
    const W = el.clientWidth
    const H = el.clientHeight
    if (!W || !H) return null
    const { width: w, height: h } = image
    const fit = Math.min((W - 2 * margin) / w, (H - 2 * margin) / (h * aspect))
    const box = { x: (W - w * fit) / 2, y: (H - h * aspect * fit) / 2, w: w * fit, h: h * aspect * fit }
    r.draw(image, W, H, box)
    return box
  }

  const shown = () => (frames.length ? (paused ? frames[at] : frames[frames.length - 1]) : null)

  /** Stitches across the whole screen is knitted in, at a resolution (`pixels`: every pixel). */
  const stitchesAcross = (r: Res) => {
    const every = losslessWidth(SCREEN_W, aspect)
    return r === 'original' ? SCREEN_W : r === 'half' ? Math.round(every / 2) : every
  }

  /** Rows for `c` at `w` stitches across: the screen's shape, or (the original) a row per row. */
  const rowsAt = (c: Crop, w: number, r: Res) => (r === 'original' ? rowsPixelForPixel(c, w) : rowsFor(c, w, aspect))

  /** What a capture follows: the resolution played (the pixels as they are: every pixel). */
  const capRes = (): Res => (res === 'pixels' ? 'every' : res)

  /** The screen's pixels as they are, square, fitted on the stage; where they went. */
  const drawPixels = (frame: Uint8Array) => {
    const W = stage.clientWidth
    const H = stage.clientHeight
    if (!W || !H) return null
    const fit = Math.min((W - 2 * MARGIN) / SCREEN_W, (H - 2 * MARGIN) / SCREEN_H)
    const box = { x: (W - SCREEN_W * fit) / 2, y: (H - SCREEN_H * fit) / 2, w: SCREEN_W * fit, h: SCREEN_H * fit }
    pixelsCanvas.getContext('2d')!.putImageData(imageOf(frame, WHOLE, SCREEN_W, SCREEN_H).image, 0, 0)
    Object.assign(pixelsCanvas.style, {
      left: `${box.x}px`,
      top: `${box.y}px`,
      width: `${box.w}px`,
      height: `${box.h}px`,
    })
    return box
  }

  const draw = () => {
    dirty = false
    const frame = shown()
    if (modal.hidden || !frame) return
    pixelsCanvas.hidden = res !== 'pixels'
    canvas.hidden = res === 'pixels'
    if (res === 'pixels') frameBox = drawPixels(frame) ?? frameBox
    else {
      knit ??= new KnitRenderer(canvas)
      // the whole screen, its rows following its width (the screen's shape)
      const w = stitchesAcross(res)
      const { image } = imageOf(frame, WHOLE, w, rowsAt(WHOLE, w, res))
      frameBox = drawFitted(knit, stage, image, MARGIN) ?? frameBox
    }
    if (capturing) {
      placeCrop()
      drawCapture(frame)
    }
  }

  // ---- capturing: a crop of the frame shown, at a width, into the library ----

  /** The crop's every pixel: as many stitches across as the resolution takes per pixel at most. */
  const lossless = () => (capRes() === 'original' ? crop.w : losslessWidth(crop.w, aspect))
  const rows = () => clamp(rowsAt(crop, width, capRes()), MIN_SIZE, MAX_HEIGHT)

  const placeCrop = () => {
    const kx = frameBox.w / SCREEN_W
    const ky = frameBox.h / SCREEN_H
    Object.assign(cropEl.style, {
      left: `${frameBox.x + crop.x * kx}px`,
      top: `${frameBox.y + crop.y * ky}px`,
      width: `${crop.w * kx}px`,
      height: `${crop.h * ky}px`,
    })
  }

  const drawCapture = (frame: Uint8Array) => {
    captureKnit ??= new KnitRenderer(capturePreview)
    drawFitted(captureKnit, capturePreview, imageOf(frame, crop, width, rows()).image, 8)
    const full = lossless()
    const pct = Math.round((width / full) * 100)
    capFacts.innerHTML = `<b>${width} × ${rows()}</b> stitches · ${
      width === full ? 'every pixel' : width < full ? `shrunk to ${pct}%` : `enlarged to ${pct}%`
    }${full > MAX_WIDTH ? ` <span class="dim">(every pixel is ${full}, over ${MAX_WIDTH} needles)</span>` : ''}`
    capWidth.value = capWidthNum.value = String(width)
    everyBtn.disabled = full > MAX_WIDTH || width === full
  }

  const setWidth = (w: number) => {
    width = clamp(Math.round(w) || MIN_SIZE, MIN_SIZE, MAX_WIDTH)
    draw()
  }

  /** The crop's width as played: as many stitches per pixel as the resolution, if the needles allow. */
  const playedWidth = () => clamp(Math.round((crop.w * stitchesAcross(capRes())) / SCREEN_W), MIN_SIZE, MAX_WIDTH)

  /** A new crop: its width as played. */
  const setCrop = (c: Crop) => {
    crop = c
    width = playedWidth()
    draw()
  }

  const startCapture = () => {
    if (!frames.length || !picker.hidden) return
    setPaused(true)
    capturing = true
    capturePane.hidden = cropEl.hidden = false
    stage.classList.add('cropping')
    width = playedWidth()
    showState()
    // the stage is narrower now
    requestAnimationFrame(draw)
  }

  const endCapture = () => {
    if (!capturing) return
    capturing = false
    capturePane.hidden = cropEl.hidden = true
    stage.classList.remove('cropping')
    showState()
    requestAnimationFrame(draw)
  }

  /** A point on the stage in pixels of the screen (fractions; outside the frame is clamped). */
  const toPixel = (e: PointerEvent) => {
    const r = stage.getBoundingClientRect()
    return {
      x: clamp(((e.clientX - r.left - frameBox.x) / frameBox.w) * SCREEN_W, 0, SCREEN_W),
      y: clamp(((e.clientY - r.top - frameBox.y) / frameBox.h) * SCREEN_H, 0, SCREEN_H),
    }
  }

  /** The crop between a fixed corner and a moving one, in whole pixels, at least MIN_SIZE. */
  const cropBetween = (a: { x: number; y: number }, b: { x: number; y: number }): Crop => {
    const side = (p: number, q: number, max: number) => {
      let lo = Math.round(Math.min(p, q))
      let hi = Math.round(Math.max(p, q))
      if (hi - lo < MIN_SIZE) {
        // grow toward the moving corner
        if (q >= p) hi = Math.min(max, lo + MIN_SIZE)
        else lo = Math.max(0, hi - MIN_SIZE)
        if (hi - lo < MIN_SIZE) [lo, hi] = q >= p ? [hi - MIN_SIZE, hi] : [lo, lo + MIN_SIZE]
      }
      return [lo, hi]
    }
    const [x0, x1] = side(a.x, b.x, SCREEN_W)
    const [y0, y1] = side(a.y, b.y, SCREEN_H)
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }

  stage.addEventListener('pointerdown', (e) => {
    if (!capturing || e.button !== 0) return
    e.preventDefault()
    const t = e.target as HTMLElement
    const start = toPixel(e)
    const from = { ...crop }
    let move: (p: { x: number; y: number }) => void
    const corner = t.dataset.corner
    if (corner) {
      // pull a corner: the opposite one stays
      const fixed = {
        x: corner.includes('w') ? from.x + from.w : from.x,
        y: corner.includes('n') ? from.y + from.h : from.y,
      }
      move = (p) => setCrop(cropBetween(fixed, p))
    } else if (t === cropEl) {
      move = (p) =>
        setCrop({
          ...from,
          x: clamp(Math.round(from.x + p.x - start.x), 0, SCREEN_W - from.w),
          y: clamp(Math.round(from.y + p.y - start.y), 0, SCREEN_H - from.h),
        })
    } else {
      // a new box from here
      move = (p) => setCrop(cropBetween(start, p))
    }
    stage.setPointerCapture(e.pointerId)
    const onMove = (m: PointerEvent) => move(toPixel(m))
    stage.addEventListener('pointermove', onMove)
    stage.addEventListener('pointerup', () => stage.removeEventListener('pointermove', onMove), { once: true })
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
    pauseBtn.innerHTML = paused ? '<i class="las la-play"></i> Play' : '<i class="las la-pause"></i> Pause'
    captureBtn.disabled = !frames.length || capturing || !picker.hidden
    pauseBtn.disabled = !gb || !picker.hidden
    // the timeline is the game's: not over the games
    scrub.hidden = !paused || !frames.length || !picker.hidden
    if (!scrub.hidden) {
      scrubRange.max = String(frames.length - 1)
      scrubRange.value = String(at)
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
    if (!paused) endCapture()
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
    if (!frame || !capturing) return
    const height = rows()
    const state: PatternState = {
      width,
      height,
      aspect,
      cells: imageOf(frame, crop, width, height).cells,
      threads: [...threads],
      colors: SLOTS,
    }
    const item = library.add(state, title || 'Game Boy')
    endCapture()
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
    if (on) {
      setPaused(true)
      endCapture()
      renderPicker()
    }
    picker.hidden = !on
    showState()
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
      endCapture()
      crop = { ...WHOLE }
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
      if (dirty && captureBtn.disabled) showState()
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
    // Escape closes the palette menu, then leaves the capture, then the view
    if (e.key === 'Escape' && (!paletteMenu.hidden || !keysPane.hidden)) {
      e.stopPropagation()
      togglePaletteMenu(false)
      toggleKeys(false)
      return
    }
    if (e.key === 'Escape' && capturing) {
      e.stopPropagation()
      endCapture()
      return
    }
    if ((e.target as HTMLElement).matches('input:not([type=range]), textarea, select')) return
    if (capturing && e.key === 'Enter') {
      e.preventDefault()
      save()
      return
    }
    if (e.code === 'Space') {
      e.preventDefault()
      if (!e.repeat) setPaused(!paused)
      return
    }
    if (e.code === 'KeyM') {
      e.preventDefault()
      if (!e.repeat) toggleSound()
      return
    }
    if (e.code === 'KeyS') {
      e.preventDefault()
      if (!e.repeat && !capturing) startCapture()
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
  captureBtn.addEventListener('click', startCapture)
  closeBtn.addEventListener('click', () => close())
  capWidth.min = capWidthNum.min = String(MIN_SIZE)
  capWidth.max = capWidthNum.max = String(MAX_WIDTH)
  capWidth.addEventListener('input', () => setWidth(Number(capWidth.value)))
  capWidthNum.addEventListener('change', () => setWidth(Number(capWidthNum.value)))
  modal.querySelector('#playCapWholeBtn')!.addEventListener('click', () => setCrop({ ...WHOLE }))
  everyBtn.addEventListener('click', () => setWidth(lossless()))
  modal.querySelector('#playCapCancelBtn')!.addEventListener('click', endCapture)
  modal.querySelector('#playCapAddBtn')!.addEventListener('click', save)
  scrubRange.addEventListener('input', () => stepTo(Number(scrubRange.value)))
  backBtn.addEventListener('click', () => stepTo(at - 1))
  fwdBtn.addEventListener('click', () => stepTo(at + 1))
  // buttons don't keep the focus: Space and Enter are the game's
  modal.addEventListener('mousedown', (e) => {
    if ((e.target as HTMLElement).closest('button')) e.preventDefault()
  })
  const resized = new ResizeObserver(draw)
  resized.observe(stage)
  resized.observe(capturePreview)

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
    endCapture()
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
