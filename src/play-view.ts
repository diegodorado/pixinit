// The Game Boy view (experimental): a game played knitted, every pixel a stitch in the yarns of the
// pattern on the canvas, lightest shade in the lightest yarn. The last 3 seconds are kept: pause,
// step back through them, and keep a frame in the library as a pattern.
import { GameBoy, romTitle, SCREEN_H, SCREEN_W, type Button } from './gb.ts'
import { hexToOklch } from './color.ts'
import { KnitRenderer } from './knit-render.ts'
import type { Library } from './library.ts'
import { MAX_HEIGHT, MIN_SIZE, resample, SLOTS, toRgba, type PatternState } from './pattern.ts'
import { clamp } from './util.ts'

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
const SHAPE_KEY = 'pixinit.play.shape'

/** How the screen's rows become rows of stitches. */
type Shape = 'screen' | 'rows'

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
  const empty = modal.querySelector<HTMLElement>('#playEmpty')!
  const titleEl = modal.querySelector<HTMLElement>('#playTitle')!
  const noteEl = modal.querySelector<HTMLElement>('#playNote')!
  const romBtn = modal.querySelector<HTMLButtonElement>('#playRomBtn')!
  const romFile = modal.querySelector<HTMLInputElement>('#playRomFile')!
  const pauseBtn = modal.querySelector<HTMLButtonElement>('#playPauseBtn')!
  const saveBtn = modal.querySelector<HTMLButtonElement>('#playSaveBtn')!
  const closeBtn = modal.querySelector<HTMLButtonElement>('#playCloseBtn')!
  const shapeBtns = modal.querySelectorAll<HTMLButtonElement>('#playShape button')
  const scrub = modal.querySelector<HTMLElement>('#playScrub')!
  const scrubRange = modal.querySelector<HTMLInputElement>('#playScrubRange')!
  const scrubTime = modal.querySelector<HTMLElement>('#playScrubTime')!
  const backBtn = modal.querySelector<HTMLButtonElement>('#playBackBtn')!
  const fwdBtn = modal.querySelector<HTMLButtonElement>('#playFwdBtn')!

  let knit: KnitRenderer | null = null
  let audio: AudioContext | null = null
  let gb: GameBoy | null = null
  let title = ''
  let paused = false
  let raf = 0
  let lastTime = 0
  let dirty = false
  let shape: Shape = localStorage.getItem(SHAPE_KEY) === 'rows' ? 'rows' : 'screen'

  /** The last frames, oldest first (buffers reused once there are HISTORY of them). */
  const frames: Uint8Array[] = []
  /** The frame shown while paused, an index in `frames`. */
  let at = 0

  // the yarns, read on opening: slot per shade, lightest yarn for the lightest shade
  let threads: string[] = []
  let aspect = 1.5
  let slotOf = [0, 1, 2, 3]

  const readYarns = () => {
    const y = host.yarns()
    threads = [...y.threads]
    aspect = y.aspect
    slotOf = threads
      .slice(0, SLOTS)
      .map((t, slot) => ({ slot, L: hexToOklch(t).L }))
      .sort((p, q) => q.L - p.L)
      .map((s) => s.slot)
  }

  const rows = () => (shape === 'rows' ? SCREEN_H : clamp(Math.round(SCREEN_H / aspect), MIN_SIZE, MAX_HEIGHT))

  /** A frame of shades as stitches: slots, as many rows as the shape asks. */
  const cellsOf = (shades: Uint8Array) => {
    const cells = new Uint8Array(shades.length)
    for (let i = 0; i < shades.length; i++) cells[i] = slotOf[shades[i]]
    return resample(cells, SCREEN_W, SCREEN_H, SCREEN_W, rows())
  }

  const shown = () => (frames.length ? (paused ? frames[at] : frames[frames.length - 1]) : null)

  const draw = () => {
    dirty = false
    const frame = shown()
    if (modal.hidden || !frame) return
    knit ??= new KnitRenderer(canvas)
    const W = stage.clientWidth
    const H = stage.clientHeight
    if (!W || !H) return
    const height = rows()
    const image = new ImageData(SCREEN_W, height)
    toRgba(cellsOf(frame), threads, image.data)
    const fit = Math.min((W - 2 * MARGIN) / SCREEN_W, (H - 2 * MARGIN) / (height * aspect))
    const w = SCREEN_W * fit
    const h = height * aspect * fit
    knit.draw(image, W, H, { x: (W - w) / 2, y: (H - h) / 2, w, h })
  }

  const keepFrame = (shades: Uint8Array) => {
    const buf = frames.length < HISTORY ? new Uint8Array(shades.length) : frames.shift()!
    buf.set(shades)
    frames.push(buf)
    dirty = true
  }

  // ---- the bar and the scrubber ----

  const showState = () => {
    empty.hidden = !!gb
    titleEl.textContent = title
    pauseBtn.disabled = !gb
    pauseBtn.innerHTML = paused ? '<i class="las la-play"></i> Play' : '<i class="las la-pause"></i> Pause'
    saveBtn.disabled = !frames.length
    shapeBtns.forEach((b) => b.classList.toggle('selected', b.dataset.shape === shape))
    scrub.hidden = !paused || !frames.length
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
    if (!frame) return
    const state: PatternState = {
      width: SCREEN_W,
      height: rows(),
      aspect,
      cells: cellsOf(frame),
      threads: [...threads],
      colors: SLOTS,
    }
    const item = library.add(state, title || 'Game Boy')
    note(`Kept “${item.name}” in the library`)
  }

  // ---- the game ----

  const load = async (file: File) => {
    // made on a click, so it may play
    audio ??= new AudioContext()
    try {
      const rom = await file.arrayBuffer()
      const next = await GameBoy.start(rom, audio, keepFrame)
      gb?.destroy()
      gb = next
      title = romTitle(new Uint8Array(rom)) || file.name.replace(/\.[^.]*$/, '')
      frames.length = 0
      paused = false
      releaseAll()
      audio.resume()
      lastTime = 0
      note('')
    } catch (e) {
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
      if (dirty) saveBtn.disabled = false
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
    if ((e.target as HTMLElement).matches('input:not([type=range]), textarea, select')) return
    if (e.code === 'Space') {
      e.preventDefault()
      if (!e.repeat) setPaused(!paused)
      return
    }
    if (e.code === 'KeyS') {
      e.preventDefault()
      if (!e.repeat) save()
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

  romBtn.addEventListener('click', () => romFile.click())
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
  saveBtn.addEventListener('click', save)
  closeBtn.addEventListener('click', () => close())
  shapeBtns.forEach((b) =>
    b.addEventListener('click', () => {
      shape = b.dataset.shape === 'rows' ? 'rows' : 'screen'
      localStorage.setItem(SHAPE_KEY, shape)
      showState()
      draw()
    }),
  )
  scrubRange.addEventListener('input', () => stepTo(Number(scrubRange.value)))
  backBtn.addEventListener('click', () => stepTo(at - 1))
  fwdBtn.addEventListener('click', () => stepTo(at + 1))
  // buttons don't keep the focus: Space and Enter are the game's
  modal.addEventListener('mousedown', (e) => {
    if ((e.target as HTMLElement).closest('button')) e.preventDefault()
  })
  new ResizeObserver(draw).observe(stage)

  /** Open: a game left here waits, paused. */
  const open = () => {
    modal.hidden = false
    readYarns()
    showState()
    draw()
    lastTime = 0
    raf = requestAnimationFrame(loop)
  }

  const close = () => {
    if (modal.hidden) return
    setPaused(true)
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
