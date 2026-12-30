import { KnitRenderer } from './knit-render.ts'
import { IMAGE_STEPS, NO_VIEW } from './pipeline.ts'
import { History } from './history.ts'
import './app.sass'
import { Passap } from './machines/passap.ts'
import { Brother, BROTHER_MODELS } from './machines/brother.ts'
import type { Machine, StatusFn } from './machines/types.ts'
import { ask, asking } from './ask.ts'
import { $, clamp, getContext } from './util.ts'
import { createImportDialog } from './import-dialog.ts'
import { createSizePane, type Sized } from './size-pane.ts'
import { createThreadPicker } from './thread-picker.ts'
import sampleUrl from './sample.svg'
import { type Held, imageChanged, loadSettings, pipelineCells, readIndexed } from './import-image.ts'
import { createCamera } from './camera.ts'
import { closeMenus, menuKeys } from './menu-keys.ts'
import { KEYS_HELP, mountKeysHelp } from './keys-help.ts'
import { mountStitchMenu } from './stitch-menu.ts'
import { createMachinePage } from './machine-page.ts'
import { createYarnsPage } from './yarns-page.ts'
import { createMovie } from './movie.ts'
import { createFullscreen } from './fullscreen.ts'
import { isMovie, isPicture, loadError, pictureBlob } from './picture-file.ts'
import { createSplash } from './splash.ts'
import { Library } from './library.ts'
import { importLibrary, libraryFileName, libraryToJson } from './library-file.ts'
import { createLibraryView } from './library-view.ts'
import { mountPaletteMenu } from './palette-menu.ts'
import { findPalette, patternPalettes, PICTURE, pictureThreads } from './palettes.ts'
import { createPlayView } from './play-view.ts'
import { nameField } from './name-field.ts'
import {
  DEFAULT_THREADS,
  DEFAULT_CATALOG,
  normalizeColor,
  DEFAULT_ASPECT,
  NO_CROP,
  SLOTS,
  type ImageColors,
  brushRect,
  floodFill,
  stamp,
  strokeLine,
  decodeState,
  encodeState,
  type PatternState,
  moveSlot,
  pickThread,
  reduceColors,
  resample,
  toRgba,
  patternPng,
} from './pattern.ts'

// get all required html elements
const canvas = $<HTMLCanvasElement>('canvas')
const knitCanvas = $<HTMLCanvasElement>('knitCanvas')
const cursor = $('cursor')
const ctx = getContext(canvas)

// the knitted look over the drawing canvas
const knitView = new KnitRenderer(knitCanvas)
const filepicker = $<HTMLInputElement>('filepicker')
const serialBtn = $('serialBtn')
const importViewBtn = $('importViewBtn')
const exportBtn = $('exportBtn')
const exportMenu = $<HTMLUListElement>('exportMenu')
const paletteBtns = [$('paletteBtn0'), $('paletteBtn1'), $('paletteBtn2'), $('paletteBtn3')]
const canvasWrapper = $('canvasWrapper')
const workspace = $('workspace')
const zoomPct = $('zoomPct')
const sizeBtn = $('sizeBtn')
const statusEl = $('status')
const toast = $('toast')

const hideToast = () => {
  toast.hidden = true
}

/** An error, in the toast at the bottom until it's closed (the app has no other messages). */
const showError = (message: string) => {
  console.error(message)
  statusEl.textContent = message
  toast.className = 'toast error'
  toast.hidden = false
}

/** A machine's messages: in the machine view; an error also here when that view isn't open. */
const machineStatus: StatusFn = (message, level = 'info') => {
  if (level === 'debug') return console.debug(message)
  console.log(message)
  machinePage.message(message, level)
  if (level === 'error' && !machinePage.isOpen) showError(message)
}

const machines: Machine[] = [
  new Passap(machineStatus),
  ...BROTHER_MODELS.map((model) => new Brother(machineStatus, model)),
]
const findMachine = (id: string | null) => machines.find((m) => m.id === id)
let machine: Machine = findMachine(localStorage.getItem('machine')) ?? machines[0]

// the pattern: the source of truth, the canvas only shows it
let width = 64
let height = 64
let aspect = DEFAULT_ASPECT
let cells = new Uint8Array(width * height)
let threads = [...DEFAULT_THREADS]
/** How many colors the pattern is knitted with: slots past it are hidden and unused. */
let colors = SLOTS

// the user's yarns: what the picker offers. Starts as DEFAULT_CATALOG, kept in localStorage.
const loadCatalog = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('yarns') ?? 'null')
    const colors = Array.isArray(saved) ? saved.map((c) => normalizeColor(String(c))).filter(Boolean) : []
    if (colors.length) return [...new Set(colors as string[])]
  } catch {
    // ignore a broken entry
  }
  return [...DEFAULT_CATALOG]
}
let catalog = loadCatalog()

const setCatalog = (next: string[]) => {
  catalog = [...new Set(next)]
  localStorage.setItem('yarns', JSON.stringify(catalog))
}

// ui state
let mouseDown = false
/** Threads shown while choosing a color in the picker; null when not previewing. */
let previewThreads: string[] | null = null
const PALETTE_KEY = 'pixinit.palette'
/**
 * The palette picked (its id), the same in the library, Play and Picture; a view without it shows its
 * first one, the yarns of its own. In the library patterns keep their yarns; editing, they're seen in those.
 */
let seenIn = localStorage.getItem(PALETTE_KEY) ?? PICTURE
const setSeenIn = (id: string) => {
  seenIn = id
  localStorage.setItem(PALETTE_KEY, id)
}
/** One only looked at, under the pointer in the menu. */
let tryingPalette: string | null = null
let x = 0
let y = 0
let cellWidth: number
let cellHeight: number
let paletteIndex = 0

/** Draw the pattern on a 2d context of the pattern's size. */
const drawPattern = (context: CanvasRenderingContext2D, shown = shownThreads()) => {
  const image = context.createImageData(width, height)
  toRgba(cells, shown, image.data)
  context.putImageData(image, 0, 0)
}

/** The knitted look over the whole workspace, the pattern where the wrapper puts it. */
const drawKnit = () => {
  if (knitRect.w > 0) knitView.draw(canvas, workspace.clientWidth, workspace.clientHeight, knitRect)
}

/** Redraw the canvas (and the knit preview) from the pattern. */
const render = () => {
  drawPattern(ctx)
  drawKnit()
}

const palettes = () => patternPalettes(threads.slice(0, colors), catalog)

/** The yarns the canvas is seen in: those being chosen, else its own or the palette's. */
const shownThreads = () => {
  const id = tryingPalette ?? (view === 'draw' ? PICTURE : seenIn)
  if (previewThreads || id === PICTURE) return previewThreads ?? threads
  const palette = findPalette(palettes(), id)
  return palette.id === PICTURE ? threads : pictureThreads(threads.slice(0, colors), palette, catalog)
}

// --- drawing tools

type Tool = 'pencil' | 'fill'
const BRUSH_SIZES = [1, 2, 3, 4, 5, 6, 8]

let tool: Tool = 'pencil'
let brushSize = BRUSH_SIZES.includes(Number(localStorage.getItem('brushSize')))
  ? Number(localStorage.getItem('brushSize'))
  : 1

const pencilBtn = $('pencilBtn')
const fillBtn = $('fillBtn')
const brushSizeBtn = $('brushSizeBtn')
const brushMenu = $('brushMenu')

/** The cells the current tool covers at the cursor: the pencil square, or one cell for fill. */
const cursorRect = () => brushRect(x, y, tool === 'pencil' ? brushSize : 1, width, height)

const placeCursor = () => {
  const r = cursorRect()
  cursor.style.left = `${canvas.offsetLeft + r.x * cellWidth}px`
  cursor.style.top = `${canvas.offsetTop + r.y * cellHeight}px`
  cursor.style.width = `${Math.floor(r.w * cellWidth)}px`
  cursor.style.height = `${Math.floor(r.h * cellHeight)}px`
}

const updateToolUI = () => {
  pencilBtn.classList.toggle('active', tool === 'pencil')
  fillBtn.classList.toggle('active', tool === 'fill')
  brushSizeBtn.textContent = `${brushSize}`
  for (const b of brushMenu.children)
    b.classList.toggle('selected', Number((b as HTMLElement).dataset.size) === brushSize)
  placeCursor()
}

const setTool = (t: Tool) => {
  tool = t
  updateToolUI()
}

const setBrushSize = (size: number) => {
  brushSize = size
  localStorage.setItem('brushSize', `${size}`)
  tool = 'pencil'
  updateToolUI()
}

const stepBrushSize = (dir: 1 | -1) => {
  const i = clamp(BRUSH_SIZES.indexOf(brushSize) + dir, 0, BRUSH_SIZES.length - 1)
  setBrushSize(BRUSH_SIZES[i])
}

const toggleBrushMenu = (open = brushMenu.hidden) => {
  brushMenu.hidden = !open
  brushSizeBtn.classList.toggle('open', open)
  if (open) brushMenu.style.top = `${brushSizeBtn.offsetTop}px`
}

const updateCursorSize = () => {
  const { clientWidth, clientHeight, width, height } = canvas
  cellWidth = clientWidth / width
  cellHeight = clientHeight / height
  placeCursor()
}

/** After a stroke or fill: the cells are now the pattern, not the imported image. */
const commitDrawing = () => {
  // the first change of a stroke makes it one undo step
  if (strokeBefore) {
    undoHistory.push(strokeBefore)
    strokeBefore = null
    updateHistoryUI()
  }
  if (importedImage) {
    importedImage = null
    updatePatternInfo()
  }
  render()
  saveState()
}

const handleCanvasMouseDown = (ev: MouseEvent) => {
  if (ev.button !== 0 || spaceDown) return
  moveCursor(ev)
  // no painting while resizing (the press closed the pane first: this is the one after)
  if (sizePane.isOpen) return
  strokeBefore = snapshot()
  if (tool === 'fill') {
    if (floodFill(cells, width, height, x, y, paletteIndex)) commitDrawing()
    return
  }
  mouseDown = true
  if (stamp(cells, width, height, x, y, brushSize, paletteIndex)) commitDrawing()
}

const handleCanvasMouseUp = () => {
  mouseDown = false
  strokeBefore = null
}

/** Track the cell under the mouse; returns whether it changed. */
const moveCursor = (ev: MouseEvent) => {
  const newX = clamp(Math.floor(ev.offsetX / cellWidth), 0, width - 1)
  const newY = clamp(Math.floor(ev.offsetY / cellHeight), 0, height - 1)
  if (x === newX && y === newY) return false
  x = newX
  y = newY
  placeCursor()
  return true
}

const handleCanvasMouseMove = (ev: MouseEvent) => {
  const [px, py] = [x, y]
  if (!moveCursor(ev) || !mouseDown || tool !== 'pencil') return
  // fill in from the previous cell, the mouse may have skipped some
  if (strokeLine(cells, width, height, px, py, x, y, brushSize, paletteIndex)) commitDrawing()
}

const handleCanvasMouseEnter = () => {
  cursor.style.display = 'block'
}

const handleCanvasMouseLeave = () => {
  cursor.style.display = 'none'
}

let importedImage: Held | null = null

/** Show the current pattern in the app (canvas, palette, info line) and keep it. */
const showPattern = () => {
  updatePatternInfo()
  updateSelectedColor()
  render()
  saveState()
}

/** An import is going on: the canvas before it is the last undo step, for Cancel. */
let importing = false
const beginImport = () => {
  if (importing) return
  // kept as it is: cancelling has nothing to keep
  flushSave()
  checkpoint()
  importing = true
}

/** Nothing picked yet: a sample, with every setting working on it, instead of an empty view. */
const SAMPLE_ZOOM = 3
const sampleImage = new Image()
sampleImage.src = sampleUrl
const openSample = async () => {
  importDialog.openEmpty()
  try {
    await sampleImage.decode()
  } catch {
    // no sample: the view still asks for a picture
    return
  }
  // left, or a picture picked, while it loaded
  if (view !== 'picture' || importing) return
  beginImport()
  // the logo is a third of the sample's side: all of it seen, in a pattern of any shape
  importedImage = {
    image: sampleImage,
    colors: [],
    crop: { ...NO_CROP },
    view: { ...NO_VIEW, zoom: SAMPLE_ZOOM * Math.min(shapeRatio(), 1 / shapeRatio()) },
    pixelated: false,
    // its flat colors as they are: nothing to filter
    settings: { ...loadSettings(false), off: [...IMAGE_STEPS] },
    detection: null,
    sample: true,
  }
  importDialog.open(true)
  importDialog.introduce()
}

/**
 * Load an image and make it the pattern: a picture that already is one is shown as it is (with a
 * way to the importer), any other goes through the importer. Done adds it to the library as `name`
 * (without its extension), or Replace puts it in the pattern on the canvas.
 */
const importImage = (src: string, name: string, done?: () => void) => {
  const img = new Image()
  // an image from another origin needs CORS for its pixels to be read
  img.crossOrigin = 'anonymous'
  /** Hand the picture to the importer: held, and redrawn from it by the pipeline. */
  const process = (pixelated: boolean, mirror = false) => {
    importedImage = {
      image: img,
      colors: [],
      crop: { ...NO_CROP },
      view: { ...NO_VIEW, mirror },
      pixelated,
      settings: loadSettings(pixelated),
      detection: null,
    }
    importDialog.open(true)
    importDialog.introduce()
    importDialog.detect()
  }
  img.onload = () => {
    beginImport()
    // a file: the camera goes off
    camera.stop()
    movie.stop()
    updateCameraBar()
    // the canvas's pattern is kept until Done says whether the picture replaces it or is a new one
    importedImage = null
    importName = name.replace(/\.[^.]+$/, '') || null
    done?.()
    // already a pattern (pixel art in a few colors): as it is, or to the importer as pixel art
    const ix = readIndexed(img)
    if (typeof ix === 'string') process(false)
    else importDialog.openIndexed(ix, (mirror) => process(true, mirror))
  }
  img.onerror = () => {
    done?.()
    showError(loadError(name))
  }
  img.src = src
}

/** Import a picture's file, or a movie's, picked or dropped. */
const importFile = async (file: File) => {
  if (isMovie(file)) return openMovie(file)
  const url = URL.createObjectURL(await pictureBlob(file))
  importImage(url, file.name, () => URL.revokeObjectURL(url))
}

// ---- the camera as the picture: live in the importer until snapped (camera.ts) ----

/**
 * While live, the palette (and yarns) is held: a new one changes every yarn a little, and each
 * stitch's grain is seeded by its color, so the whole fabric would jump. Only while the camera
 * settles (its exposure) is it made again, every so often; then on Snap, or a setting changed.
 */
const CAMERA_SETTLE_MS = 1500
const CAMERA_SETTLE_EVERY_MS = 300
let cameraStart = 0
let cameraPalette = 0
/** The camera is looked at as a mirror, unless it was turned off (or it faces away). */
let cameraMirror = true

const camera = createCamera(() => {
  const held = importedImage
  if (!held || held.image !== camera.canvas) return
  imageChanged(camera.canvas)
  // the person found was in another frame
  held.detection = null
  held.detectionNote = undefined
  const now = performance.now()
  const settling = now - cameraStart < CAMERA_SETTLE_MS
  const repalette = !camera.live || (settling && now - cameraPalette > CAMERA_SETTLE_EVERY_MS)
  if (repalette) cameraPalette = now
  importDialog.pictureChanged(repalette)
})

// ---- a movie as the picture: played in a loop until paused on a frame (movie.ts) ----

/** Paused, the person is looked for once no other frame was asked for in this long. */
const MOVIE_DETECT_MS = 400
/** Playing, the palette is held as the camera's, until the scene changes: this far, on average (0..255). */
const SCENE_CHANGE = 30
const SCENE_EVERY_MS = 500
const SCENE_SIDE = 16
const sceneContext = getContext(
  Object.assign(document.createElement('canvas'), { width: SCENE_SIDE, height: SCENE_SIDE }),
)
/** The frame the palette was made from, tiny. */
let scene: Uint8ClampedArray | null = null
let sceneAt = 0
let movieDetect: ReturnType<typeof setTimeout> | undefined

/** Whether the frame is so unlike the palette's that it needs its own. */
const sceneChanged = () => {
  const now = performance.now()
  if (scene && movie.playing && now - sceneAt < SCENE_EVERY_MS) return false
  sceneContext.drawImage(movie.canvas, 0, 0, SCENE_SIDE, SCENE_SIDE)
  const { data } = sceneContext.getImageData(0, 0, SCENE_SIDE, SCENE_SIDE)
  const before = scene
  if (
    before &&
    movie.playing &&
    data.reduce((sum, v, i) => sum + Math.abs(v - before[i]), 0) < SCENE_CHANGE * SCENE_SIDE * SCENE_SIDE * 3
  )
    return false
  scene = data
  sceneAt = now
  return true
}

const movieFrame = () => {
  const held = importedImage
  if (!held || held.image !== movie.canvas) return
  imageChanged(movie.canvas)
  // the person found was in another frame
  held.detection = null
  held.detectionNote = undefined
  importDialog.pictureChanged(sceneChanged())
  updateMovieTime()
  clearTimeout(movieDetect)
  if (!movie.playing) movieDetect = setTimeout(() => importDialog.detect(), MOVIE_DETECT_MS)
}

const movie = createMovie(movieFrame, () => {
  // paused: the frame is worked on as a photo, in its own colors
  if (!movie.playing) movieFrame()
  updateCameraBar()
})

const movieBar = $('movieBar')
const moviePlayBtn = $('moviePlayBtn')
const movieRange = $<HTMLInputElement>('movieRange')
const movieTime = $('movieTime')

const clock = (s: number) => `${Math.floor(s / 60)}:${(Math.floor((s % 60) * 10) / 10).toFixed(1).padStart(4, '0')}`
const updateMovieTime = () => {
  movieRange.max = `${movie.duration}`
  movieRange.value = `${movie.time}`
  movieTime.textContent = `${clock(movie.time)} / ${clock(movie.duration)}`
}

const updateMovieBar = () => {
  movieBar.hidden = !movie.isOn
  if (!movie.isOn) return
  moviePlayBtn.querySelector('i')!.className = `las ${movie.playing ? 'la-pause' : 'la-play'}`
  moviePlayBtn.title = movie.playing ? 'Pause on this frame, to adjust and add (Space)' : 'Play (Space)'
  moviePlayBtn.ariaLabel = movie.playing ? 'Pause' : 'Play'
  updateMovieTime()
}

const openMovie = async (file: File) => {
  try {
    if (!(await movie.open(file))) return
  } catch {
    showError(
      `Could not play ${file.name}: it's damaged, or in a format this browser can't play (MP4 or WebM work best)`,
    )
    return
  }
  beginImport()
  stopCountdown()
  camera.stop()
  importName = file.name.replace(/\.[^.]+$/, '') || null
  scene = null
  importedImage = {
    image: movie.canvas,
    colors: [],
    crop: { ...NO_CROP },
    view: { ...NO_VIEW },
    pixelated: false,
    settings: loadSettings(false),
    detection: null,
  }
  imageChanged(movie.canvas)
  importDialog.open(true)
  importDialog.introduce()
  movie.play()
}

/** Its keys: Space plays and pauses, the arrows go frame by frame (Shift: a second). */
const movieKey = (e: KeyboardEvent) => {
  if (view !== 'picture' || !movie.isOn || asking() || e.ctrlKey || e.metaKey || e.altKey) return false
  const target = e.target as HTMLElement
  if (e.code === 'Space') {
    if (target.matches('input:not([type=range]), select, summary')) return false
    if (!e.repeat) movie.playing ? movie.pause() : movie.play()
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    // the other sliders and the fields keep theirs
    if (target !== movieRange && target.matches('input, select')) return false
    const by = e.key === 'ArrowLeft' ? -1 : 1
    if (e.shiftKey) movie.seek(movie.time + by)
    else movie.step(by)
  } else return false
  e.preventDefault()
  return true
}

const importDoneBtn = $<HTMLButtonElement>('importDoneBtn')
const cameraBar = $('cameraBar')
const cameraSnapBtn = $<HTMLButtonElement>('cameraSnapBtn')
const cameraPick = $<HTMLSelectElement>('cameraPick')
const cameraTimerBtn = $<HTMLButtonElement>('cameraTimerBtn')
const cameraCount = $('cameraCount')
const CAMERA_TIMER_KEY = 'pixinit.camera.timer'
/** Snap waits this long when the timer is on. */
const CAMERA_TIMER_S = 3
let cameraTimer = localStorage.getItem(CAMERA_TIMER_KEY) === '1'
/** The countdown going on, if any. */
let countdown: ReturnType<typeof setInterval> | undefined

const stopCountdown = () => {
  clearInterval(countdown)
  countdown = undefined
  cameraCount.hidden = true
}

const updateCameraBar = () => {
  cameraBar.hidden = !camera.isOn
  // the sample, or nothing yet: neither, and where from instead of Add
  const picked = importDialog.indexed || (importedImage !== null && !importedImage.sample)
  const source = camera.isOn ? 'camera' : picked ? 'file' : 'none'
  importDialog.el.querySelector('.dialog')!.classList.toggle('sample', !picked)
  const toggle = $('pictureSource').querySelector<HTMLElement>('.toggle')!
  toggle.dataset.on = source
  for (const b of toggle.querySelectorAll<HTMLElement>('button'))
    b.classList.toggle('selected', b.dataset.source === source)
  // the camera live: every setting works on it; a still (Snap) is what's added
  const live = camera.isOn && camera.live
  importDoneBtn.disabled = live || movie.playing
  importDoneBtn.title = live
    ? 'Snap a frame first'
    : movie.playing
      ? 'Pause on a frame first (Space)'
      : 'Add it to the library'
  updateMovieBar()
  cameraSnapBtn.querySelector('.label')!.textContent = camera.live ? 'Snap' : 'Retake'
  cameraSnapBtn.querySelector('i')!.className = `las ${camera.live ? 'la-camera' : 'la-redo-alt'}`
  cameraSnapBtn.title = camera.live
    ? `Keep this frame${cameraTimer ? ` in ${CAMERA_TIMER_S} seconds` : ''}, to adjust and add (Space)`
    : 'Back to the live camera (Space)'
  cameraSnapBtn.classList.toggle('primary', camera.live)
  cameraTimerBtn.hidden = !camera.live
  cameraTimerBtn.classList.toggle('on', cameraTimer)
  cameraPick.hidden = camera.devices.length < 2
  cameraPick.innerHTML = camera.devices
    .map((d, i) => `<option value="${d.deviceId}">${d.label || `Camera ${i + 1}`}</option>`)
    .join('')
  if (camera.deviceId) cameraPick.value = camera.deviceId
}

/** Snapped: the frame is kept, and worked on as a photo (with the person found, if Background needs it). */
const setCameraLive = (live: boolean) => {
  stopCountdown()
  if (!camera.isOn || live === camera.live) return
  camera.live = live
  if (!live) {
    importDialog.pictureChanged(true)
    importDialog.detect()
  }
  updateCameraBar()
}

/** Snap, or Retake; with the timer, Snap counts down first (pressed again, it stops counting). */
const cameraSnap = () => {
  if (!camera.live || !cameraTimer) return setCameraLive(!camera.live)
  if (countdown !== undefined) return stopCountdown()
  let left = CAMERA_TIMER_S
  cameraCount.textContent = `${left}`
  cameraCount.hidden = false
  countdown = setInterval(() => {
    left--
    if (left > 0) cameraCount.textContent = `${left}`
    else setCameraLive(false)
  }, 1000)
}

const openCamera = async (deviceId?: string) => {
  const facedAway = camera.facesAway
  try {
    await camera.start(deviceId)
  } catch (e) {
    const err = e as DOMException
    showError(
      err.name === 'NotAllowedError'
        ? 'The camera was not allowed: allow it in the browser to use it here'
        : err.name === 'NotFoundError'
          ? 'No camera was found'
          : `Camera: ${err.message}`,
    )
    return
  }
  // another camera: the same import, a new picture
  if (!deviceId || importedImage?.image !== camera.canvas) {
    beginImport()
    movie.stop()
    importName = 'Camera'
    importedImage = {
      image: camera.canvas,
      colors: [],
      crop: { ...NO_CROP },
      view: { ...NO_VIEW, mirror: cameraMirror && !camera.facesAway },
      pixelated: false,
      settings: loadSettings(false),
      detection: null,
    }
    cameraStart = cameraPalette = performance.now()
    importDialog.open(true)
    importDialog.introduce()
  } else if (camera.facesAway !== facedAway) importDialog.setMirror(cameraMirror && !camera.facesAway)
  updateCameraBar()
}

const handleFileChange = () => {
  const [file] = filepicker.files ?? []
  if (!file) return
  importFile(file)
  // reset so picking the same file again still triggers change
  filepicker.value = ''
}

const CANVAS_MARGIN = 24
/** Zoomed all the way out: three quarters of the fitted size. */
const ZOOM_MIN = 0.75
/** Zoomed in, a stitch is at most this wide, in CSS pixels. */
const MAX_STITCH_PX = 96
const ZOOM_STEP = 1.25
/** Panned away, at least this much of the pattern stays in view. */
const KEEP_IN_VIEW = 48

let zoom = 1
let panX = 0
let panY = 0
/** The size shown last: another size starts fitted. */
let shownSize = ''
/** The pattern's place in the workspace (CSS pixels), where the knitted look is drawn. */
let knitRect = { x: 0, y: 0, w: 0, h: 0 }

/** The pattern's knitted shape: columns by rows times the stitch ratio. */
const shapeRatio = () => width / (height * aspect)

/** The fitted pattern's width in the workspace. */
const fitWidth = (room: DOMRect) =>
  Math.max(1, Math.min(room.width - 2 * CANVAS_MARGIN, (room.height - 2 * CANVAS_MARGIN) * shapeRatio()))

const maxZoom = (fitW: number) => Math.max(1, (MAX_STITCH_PX * width) / fitW)

/** Size and place the pattern for the zoom and pan, and draw it knitted there. */
const layoutCanvas = () => {
  const size = `${width}x${height}`
  if (size !== shownSize) {
    shownSize = size
    zoom = 1
    panX = panY = 0
  }
  const room = workspace.getBoundingClientRect()
  const fitW = fitWidth(room)
  zoom = clamp(zoom, ZOOM_MIN, maxZoom(fitW))
  // fitted or smaller: centered, nothing to pan
  if (zoom <= 1) panX = panY = 0
  const w = Math.round(fitW * zoom)
  const h = Math.round((fitW * zoom) / shapeRatio())
  panX = clamp(panX, -(room.width + w) / 2 + KEEP_IN_VIEW, (room.width + w) / 2 - KEEP_IN_VIEW)
  panY = clamp(panY, -(room.height + h) / 2 + KEEP_IN_VIEW, (room.height + h) / 2 - KEEP_IN_VIEW)
  const x = Math.round(room.width / 2 + panX - w / 2)
  const y = Math.round(room.height / 2 + panY - h / 2)
  canvasWrapper.style.left = `${x}px`
  canvasWrapper.style.top = `${y}px`
  canvasWrapper.style.width = `${w}px`
  canvasWrapper.style.height = `${h}px`
  knitRect = { x, y, w, h }
  zoomPct.textContent = `${Math.round(zoom * 100)}%`
  updatePatternInfo()
  updateCursorSize()
  drawKnit()
}

let layoutFrame = 0
/** Lay out on the next frame (a drag or a wheel fires faster than that). */
const scheduleLayout = () => {
  cancelAnimationFrame(layoutFrame)
  layoutFrame = requestAnimationFrame(layoutCanvas)
}

/** Zoom to `next`, keeping the point under (clientX, clientY) in place (by default the middle). */
const zoomTo = (next: number, clientX?: number, clientY?: number) => {
  const room = workspace.getBoundingClientRect()
  next = clamp(next, ZOOM_MIN, maxZoom(fitWidth(room)))
  const px = (clientX ?? room.left + room.width / 2) - (room.left + room.width / 2)
  const py = (clientY ?? room.top + room.height / 2) - (room.top + room.height / 2)
  panX = px - ((px - panX) * next) / zoom
  panY = py - ((py - panY) * next) / zoom
  zoom = next
  scheduleLayout()
}

const fitView = () => {
  zoom = 1
  panX = panY = 0
  scheduleLayout()
}

/** Space held: dragging pans instead of drawing. */
let spaceDown = false
let panning: { x: number; y: number } | null = null

const setSpaceDown = (down: boolean) => {
  spaceDown = down
  workspace.classList.toggle('panReady', down)
}

/** Wheel or pinch zooms at the pointer; a middle drag, a drag with Space or a drag off the pattern pans. */
const bindZoomAndPan = () => {
  workspace.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      // a mouse wheel's notches (lines, in some browsers) or a trackpad's fine steps
      const delta = e.deltaY * (e.deltaMode === 1 ? 33 : 1)
      zoomTo(zoom * Math.exp(-delta * 0.002), e.clientX, e.clientY)
    },
    { passive: false },
  )
  workspace.addEventListener('pointerdown', (e) => {
    const pan = e.button === 1 || (e.button === 0 && (spaceDown || e.target === workspace))
    if (!pan) return
    // no drawing (the canvas's mousedown doesn't follow) and no middle-button autoscroll
    e.preventDefault()
    panning = { x: e.clientX, y: e.clientY }
    workspace.setPointerCapture(e.pointerId)
    workspace.classList.add('panning')
  })
  workspace.addEventListener('pointermove', (e) => {
    if (!panning) return
    panX += e.clientX - panning.x
    panY += e.clientY - panning.y
    panning = { x: e.clientX, y: e.clientY }
    scheduleLayout()
  })
  const endPan = () => {
    panning = null
    workspace.classList.remove('panning')
  }
  workspace.addEventListener('pointerup', endPan)
  workspace.addEventListener('pointercancel', endPan)
  workspace.addEventListener('mousedown', (e) => {
    if (e.button === 1) e.preventDefault()
  })
  $('zoomInBtn').addEventListener('click', () => zoomTo(zoom * ZOOM_STEP))
  $('zoomOutBtn').addEventListener('click', () => zoomTo(zoom / ZOOM_STEP))
  $('zoomFitBtn').addEventListener('click', fitView)
  window.addEventListener('blur', () => setSpaceDown(false))
}

/** The stitch ratio changed since its panel opened: one undo step. */
let aspectStep = false
const setAspect = (a: number) => {
  if (!aspectStep) checkpoint()
  aspectStep = true
  aspect = a
  layoutCanvas()
  saveState()
}

/** Resize to w x h, resampling `from` (by default the current pattern). */
const setCanvasSize = (w: number, h: number, from: Sized = { cells, width, height }) => {
  cells = importedImage
    ? pipelineCells(importedImage, { width: w, height: h, aspect, colors }, catalog, false).cells
    : resample(from.cells, from.width, from.height, w, h)
  width = w
  height = h
  showSize()
  render()
}

/** Canvas resolution, size button and layout for the current width and height. */
const showSize = () => {
  canvas.width = width
  canvas.height = height
  layoutCanvas()
}

// --- undo / redo: whole-pattern snapshots, including the held image, so undoing back past the
// first stroke makes the image held again (lossless resizing and recoloring come back with it)

interface Snapshot {
  width: number
  height: number
  aspect: number
  cells: Uint8Array
  threads: string[]
  colors: number
  held: Held | null
  /** The library pattern the canvas was, so undo puts it back in that one. */
  item: string | null
}

const undoHistory = new History<Snapshot>()
/** The state when the current stroke started; pushed on the stroke's first change. */
let strokeBefore: Snapshot | null = null

/** A copy of the held image record: crop and colors are changed in place while it's held. */
const copyHeld = (h: Held | null) =>
  h
    ? {
        ...h,
        crop: { ...h.crop },
        view: { ...h.view },
        colors: [...h.colors],
        settings: { ...h.settings, order: [...h.settings.order], off: [...h.settings.off] },
      }
    : null

const snapshot = (): Snapshot => ({
  width,
  height,
  aspect,
  cells: cells.slice(),
  threads: [...threads],
  colors,
  held: copyHeld(importedImage),
  item: current,
})

/** Remember the current state as an undo step, before a change. */
const checkpoint = () => {
  undoHistory.push(snapshot())
  updateHistoryUI()
}

const restore = (s: Snapshot) => {
  ;({ width, height, aspect, colors } = s)
  cells = s.cells.slice()
  threads = [...s.threads]
  importedImage = copyHeld(s.held)
  setCurrent(s.item)
  paletteIndex = Math.min(paletteIndex, colors - 1)
  if (previewThreads) previewThreads = null
  showSize()
  updateColorsUI()
  updateSelectedColor()
  render()
  aspectStep = false
  drawStitch.refresh()
  saveState()
}

/** Undo (or redo); not while resizing or in the middle of a stroke. */
const stepHistory = (redo: boolean) => {
  // not inside a dialog: the import dialog has its own Cancel
  if (sizePane.isOpen || mouseDown || asking() || view !== 'draw') return
  closeThreadPicker()
  const s = redo ? undoHistory.redo(snapshot()) : undoHistory.undo(snapshot())
  if (s) restore(s)
  updateHistoryUI()
}

// --- clear: every stitch to slot 0, after a confirmation; one undo step

const undoBtn = $<HTMLButtonElement>('undoBtn')
const redoBtn = $<HTMLButtonElement>('redoBtn')

const updateHistoryUI = () => {
  undoBtn.disabled = !undoHistory.canUndo
  redoBtn.disabled = !undoHistory.canRedo
}

// the pattern is kept in the library, a moment after each change; the address never carries it
let saveId: ReturnType<typeof setTimeout> | undefined

const cancelSave = () => {
  clearTimeout(saveId)
  saveId = undefined
}

const saveState = () => {
  clearTimeout(saveId)
  saveId = setTimeout(() => {
    saveId = undefined
    keepInLibrary()
  }, 500)
}

/** A change still waiting to be kept: now. */
const flushSave = () => {
  if (saveId === undefined) return
  cancelSave()
  keepInLibrary()
}

// ---- the library (library.ts): the canvas is always one of your patterns, kept as you draw ----

const library = new Library()
// renamed or deleted in the library view: the bar follows
library.listen(() => updatePatternInfo())

/**
 * The library pattern on the canvas; null: none (nothing to edit). A reload brings
 * back this tab's; a new tab, the last one of any.
 */
let current: string | null = sessionStorage.getItem('current') ?? localStorage.getItem('current')
/** The name a new pattern gets when it's kept (an imported picture's file name). */
let importName: string | null = null

/** The pattern's name in the bar: renames it in the library (a new one: the name it gets when kept). */
const patternName = nameField($<HTMLInputElement>('nameField'), {
  get: () => library.get(current)?.name ?? importName ?? '',
  set: (name) => {
    if (current !== null) library.rename(current, name)
    else importName = name
  },
  editable: () => true,
  placeholder: 'Name',
})

const setCurrent = (id: string | null) => {
  current = id
  for (const kept of [sessionStorage, localStorage]) {
    if (id === null) kept.removeItem('current')
    else kept.setItem('current', id)
  }
  updatePatternInfo()
}

const patternState = (): PatternState => ({ width, height, aspect, cells, threads, colors })

/** The canvas into the library (not while importing: Done decides where it goes). */
const keepInLibrary = (imported = false) => {
  if (importDialog.isOpen && !imported) return
  if (current === null) {
    // a blank new canvas isn't kept: it joins on the first stroke that draws something
    if (cells.every((c) => c === 0)) return
    setCurrent(library.add(patternState(), importName ?? undefined).id)
    importName = null
  } else library.update(current, patternState())
  updatePatternInfo()
}

/** Home: a pattern looked at is the canvas's pattern (nothing drawn, nothing kept: just shown). */
const showFromLibrary = (id: string) => {
  const item = library.get(id)
  if (!item || id === current) return
  flushSave()
  importedImage = null
  applyState(item.state)
  setCurrent(id)
  // only looked at: nothing to keep
  cancelSave()
}

/** Open a library pattern on the canvas, one undo step. */
const openFromLibrary = (id: string) => {
  const item = library.get(id)
  if (!item) return
  if (item.id !== current) {
    checkpoint()
    restore({ ...item.state, held: null, item: item.id })
  }
  setView('draw')
}

/** Built for Cloudflare: Share makes a short link (worker/index.ts); elsewhere the link is the pattern. */
const SHORT_LINKS = import.meta.env.VITE_SHORT_LINKS === '1'

/** Set once the splash was left, for this tab: a reload goes straight back to the pattern. */
const STARTED_KEY = 'started'

/**
 * The pattern a link brings: a long link's (after the #), or a short link's (/p/<id>), which the
 * Worker puts in the page. Once read, the address is the plain page again, keeping the view.
 */
const takeLinkedPattern = (): string | null => {
  const short = SHORT_LINKS && /^\/p\/[^/]+$/.test(location.pathname)
  const long = location.hash.length > 1 ? location.hash : null
  if (!short && !long) return null
  window.history.replaceState(window.history.state, '', `${import.meta.env.BASE_URL}${location.search}`)
  const text = long ?? document.getElementById('sharedPattern')?.textContent?.trim()
  if (!text) showError('This shared link was not found')
  return text || null
}

/** Put a pattern on the canvas, with a fresh undo history. */
const applyState = (state: PatternState) => {
  undoHistory.clear()
  updateHistoryUI()
  threads = state.threads
  colors = state.colors
  paletteIndex = Math.min(paletteIndex, colors - 1)
  updateColorsUI()
  aspect = state.aspect
  setCanvasSize(state.width, state.height, state)
  updateSelectedColor()
}

/**
 * Open the pattern a link brings; whether there was one. One of yours opens as itself; any other joins
 * the library.
 */
const tryLoadState = async () => {
  const linked = takeLinkedPattern()
  if (!linked) return false
  try {
    const state = await decodeState(linked)
    const text = await encodeState(state)
    const own = library.get(current)
    const mine =
      own && (await encodeState(own.state)) === text
        ? own
        : (await Promise.all(library.items.map(async (i) => ((await encodeState(i.state)) === text ? i : null)))).find(
            (i) => i !== null,
          )
    applyState(state)
    if (mine) setCurrent(mine.id)
    else if (state.cells.some((c) => c !== 0)) setCurrent(library.add(state, 'Shared pattern').id)
    else setCurrent(null)
  } catch (e) {
    showError(`Could not load the shared pattern: ${(e as Error).message}`)
  }
  return true
}

/** The pattern on the canvas last time back on it (or none, if it's gone). */
const loadKept = () => {
  const item = library.get(current)
  if (item) applyState(item.state)
  else setCurrent(null)
}

// --- the splash (splash.ts): what a visit shows while the library is empty, once per tab

const leaveSplash = () => sessionStorage.setItem(STARTED_KEY, '1')

const splash = createSplash({
  // the splash stays until the import view opens (cancelling the picker comes back to it)
  photo: () => {
    leaveSplash()
    setView('picture')
  },
  play: () => {
    leaveSplash()
    setView('play')
  },
})

/** A long link pasted over the open page (only the # changes, nothing reloads): its pattern, at home. */
const openPastedLink = async () => {
  if (location.hash.length <= 1) return
  setView(HOME)
  flushSave()
  if (!(await tryLoadState())) return
  splash.hide()
  leaveSplash()
  if (libraryView.isOpen) libraryView.open()
}

/** On load: a link's pattern, else the last one; with an empty library, the splash (once in this tab). */
const start = async () => {
  await library.load()
  if (await tryLoadState()) leaveSplash()
  else {
    loadKept()
    if (view === 'draw' && current === null) setView(HOME, false)
    if (!library.items.length && !sessionStorage.getItem(STARTED_KEY) && view === HOME) splash.show()
  }
  updatePatternInfo()
  // home opened before the library had loaded: on the pattern now on the canvas
  if (libraryView.isOpen) libraryView.open()
  // the Play view, opened from the address before the pattern was loaded, had the default yarns
  playView.yarnsChanged()
}

const downloadDataUrl = (filename: string, url: string) => {
  const link = document.createElement('a')
  link.download = filename
  link.href = url
  link.click()
}

const onDownloadClick = () => {
  // the saved threads, not a color preview; an indexed PNG, exact
  const png = patternPng(cells, threads, width, height)
  const url = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
  downloadDataUrl('pattern.png', url)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The whole pattern knitted (not the view on screen), at up to 16 pixels a stitch. */
const onExportClick = () => {
  const scale = Math.min(16, 4096 / Math.max(width, height * aspect))
  const out = document.createElement('canvas')
  const renderer = new KnitRenderer(out)
  renderer.draw(canvas, Math.round(width * scale), Math.round(height * aspect * scale), undefined, 1)
  downloadDataUrl('knit.jpg', out.toDataURL('image/jpeg', 1.0))
  renderer.dispose()
}

let shareTimer: ReturnType<typeof setTimeout> | undefined

/**
 * What sharing did, on the Share button for a moment (`ms`; 0: until the next one), in place of
 * its label; null puts the label back.
 */
const shareFeedback = (text: string | null, ms = 2500) => {
  const label = exportBtn.querySelector('.label')!
  clearTimeout(shareTimer)
  label.textContent = text ?? 'Share'
  exportBtn.classList.toggle('done', text !== null)
  if (text !== null && ms) shareTimer = setTimeout(() => shareFeedback(null), ms)
}

/** A short link for a pattern, or null if it can't be made. */
const shortLink = async (hash: string): Promise<string | null> => {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}api/share`, { method: 'POST', body: hash })
    return res.ok ? ((await res.json()) as { url: string }).url : null
  } catch {
    return null
  }
}

/** Copy a link that opens this pattern: a short one on Cloudflare, else (or if it can't be made) a long one. */
const onShareClick = async () => {
  if (SHORT_LINKS) shareFeedback('Making a link…', 0)
  let short = false
  const makeLink = async () => {
    const text = await encodeState(patternState())
    const url = SHORT_LINKS ? await shortLink(text) : null
    short = url !== null
    return url ?? `${location.origin}${import.meta.env.BASE_URL}#${text}`
  }
  const link = makeLink()
  try {
    // Safari copies only within the click, which a ClipboardItem given the promise keeps
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write)
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/plain': link.then((url) => new Blob([url], { type: 'text/plain' })) }),
      ])
    else await navigator.clipboard.writeText(await link)
    shareFeedback(SHORT_LINKS && !short ? 'Long link copied' : 'Link copied')
  } catch {
    shareFeedback(null)
    showError('Could not copy the share link')
  }
}

const toggleExportMenu = (open = exportMenu.hidden) => {
  exportMenu.hidden = !open
  exportBtn.classList.toggle('open', open)
  if (open) toggleBackupMenu(false)
}

const backupBtn = $('backupBtn')
const backupMenu = $<HTMLUListElement>('backupMenu')
const toggleBackupMenu = (open = backupMenu.hidden) => {
  backupMenu.hidden = !open
  // nothing to back up yet
  backupMenu.querySelector('[data-action=exportBackup]')!.ariaDisabled = `${!library.items.length}`
  backupBtn.classList.toggle('open', open)
  if (open) toggleExportMenu(false)
}

// ---- the library backup: every pattern as one file (library-file.ts) ----

const exportBackup = async () => {
  if (!library.items.length) return
  const url = URL.createObjectURL(new Blob([await libraryToJson(library.items)], { type: 'application/json' }))
  downloadDataUrl(libraryFileName(), url)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const backupFile = $<HTMLInputElement>('backupFile')

/** Add a backup's patterns; the library opens on the newest one added. */
const importBackup = async () => {
  const file = backupFile.files?.[0]
  backupFile.value = ''
  if (!file) return
  try {
    const { added, skipped } = await importLibrary(library, await file.text())
    if (added.length) {
      setView('library')
      libraryView.open(added.reduce((a, b) => (b.created > a.created ? b : a)).id)
    } else
      await ask({
        title: 'Nothing new',
        text: skipped
          ? `${skipped === 1 ? 'The pattern' : `All ${skipped} patterns`} in that backup ${skipped === 1 ? 'is' : 'are'} already in your library.`
          : 'That backup has no patterns.',
        ok: 'OK',
        cancel: false,
      })
  } catch (e) {
    showError(`Could not import ${file.name}: ${(e as Error).message}`)
  }
}

const EXPORT_ACTIONS: Record<string, () => void> = {
  share: onShareClick,
  pattern: onDownloadClick,
  preview: onExportClick,
  exportBackup,
  importBackup: () => backupFile.click(),
}

const updateSerialBtn = () => {
  serialBtn.title = `Machine: ${machine.name}${machine.connected ? ' (connected)' : ''}`
  machinePage.refresh()
  updateViewButtons()
}

/** The name button and the size button: the pattern's name and size. */
const updatePatternInfo = () => {
  const item = library.get(current)
  patternName.refresh()
  $('nameField').classList.toggle('unsaved', !item)
  $('nameField').title = item ? 'Click to rename' : 'Kept in the library once you draw; click to name it'
  sizeBtn.innerHTML = `<b>${width}×${height}</b> <i class="las la-angle-down caret"></i>`
  sizeBtn.dataset.tooltip = 'Size and crop (R)'
}

/** Ask for a serial port and connect the machine to it; false if no port was picked. */
const connectMachine = async (m: Machine) => {
  if (!navigator.serial) return false
  let port: SerialPort
  try {
    port = await navigator.serial.requestPort({ filters: m.portFilters })
  } catch {
    return false // no port picked
  }
  await m.connect(port)
  return true
}

// the machine page: connection, what is in the machine, what goes to it
const machinePage = createMachinePage({
  modal: $('machineModal'),
  machines,
  library,
  current: () => current,
  connect: connectMachine,
  flush: flushSave,
  changed: updateSerialBtn,
  closed: () => viewClosed('machine'),
})

const onSerialClick = () => setView('machine')

// the library view: every pattern, one knitted large; Edit puts it on the canvas
const libraryView = createLibraryView({
  library,
  current: () => current,
  show: (id) => showFromLibrary(id),
  aspect: () => aspect,
  edit: (id) => openFromLibrary(id),
  catalog: () => catalog,
  palette: () => seenIn,
  setPalette: setSeenIn,
  addYarns: (yarns) => setCatalog([...catalog, ...yarns]),
  showError: (m) => showError(m),
  // the pattern on the canvas was deleted: the canvas stays, as a new one (kept again if drawn on)
  deleted: (id) => {
    if (id === current) setCurrent(null)
  },
  closed: () => viewClosed('library'),
})

// experimental: a Game Boy game played knitted, in the canvas pattern's yarns; frames go to the library
const playView = createPlayView({
  library,
  yarns: () => ({ threads, aspect }),
  catalog: () => catalog,
  palette: () => seenIn,
  setPalette: setSeenIn,
  closed: () => viewClosed('play'),
})

const tryConnectSerial = async () => {
  const ports = await navigator.serial.getPorts()

  // try to connect to the first non failing serial port allowed
  for (let i = 0; i < ports.length; i++) {
    try {
      await machine.connect(ports[i])
      // connected: stop trying the others
      break
    } catch {
      // silently ignore
    }
  }
  updateSerialBtn()
}

/** The machine pickers in the machine page's views show the machine. */
const updateMachineUI = () => {
  for (const pick of document.querySelectorAll<HTMLSelectElement>('select.machinePick')) pick.value = machine.id
}

const changeMachine = async (id: string) => {
  await machine.disconnect()
  machine = findMachine(id) ?? machines[0]
  localStorage.setItem('machine', machine.id)
  updateMachineUI()
  updateSerialBtn()
  // on the machine page: it shows the new machine
  if (view === 'machine') machinePage.open(machine)
  // reopen the previously allowed port with the new machine's settings
  if (navigator.serial) await tryConnectSerial()
}

const changePaletteIndex = (i: number) => {
  // a pending preview belongs to the previous slot
  if (previewThreads) setPreview(null)
  paletteIndex = i
  updateSelectedColor()
}

/** The pattern in a palette: its yarns change (one undo step). */
const drawPalette = mountPaletteMenu($('drawPalette'), 'Change palette', {
  groups: () => {
    const [own, ...others] = palettes()
    return [{ ...own, items: own.items.map((p) => ({ ...p, name: 'Its yarns now' })) }, ...others]
  },
  kept: () => PICTURE,
  note: 'Changes the pattern',
  opening: () => closeThreadPicker(),
  preview: (p) => {
    // back on its own: nothing is tried
    tryingPalette = p.id === PICTURE ? null : p.id
    updateSelectedColor()
    render()
  },
  keep: (p) => {
    tryingPalette = p.id
    const next = shownThreads()
    tryingPalette = null
    if (next.some((t, i) => t !== threads[i])) {
      checkpoint()
      threads = [...next]
      saveState()
      // back in the library, it's seen as it was left
      setSeenIn(PICTURE)
    }
    updateSelectedColor()
    render()
  },
})

/** The stitch ratio of the pattern on the canvas (in the library, the one selected). */
const patternRatio = {
  get: () => aspect,
  set: (a: number) => {
    setAspect(a)
    libraryView.ratioChanged()
  },
  fixed: () => (current === null ? 'No pattern yet' : null),
  opening: () => {
    aspectStep = false
  },
}
const drawStitch = mountStitchMenu($('drawStitch'), { ratio: patternRatio })
mountStitchMenu($('homeStitch'), { ratio: patternRatio })

/** Choose a slot's yarn. */
const chooseYarn = (slot: number) => {
  picker.open(slot)
}

const updateSelectedColor = () => {
  const shown = shownThreads()
  paletteBtns.forEach((btn, i) => {
    btn.classList.toggle('selected', i === paletteIndex)
    btn.style.backgroundColor = shown[i]
  })
  cursor.style.background = shown[paletteIndex]
  // its yarns may have changed (not under the pointer in the menu)
  if (tryingPalette === null) drawPalette.refresh()
  picker.update()
}

// --- thread picker and yarn editor (thread-picker.ts)

const setPreview = (next: string[] | null) => {
  previewThreads = next?.some((t, i) => t !== threads[i]) ? next : null
  updateSelectedColor()
  render()
}

const picker = createThreadPicker({
  get threads() {
    return threads
  },
  get catalog() {
    return catalog
  },
  get paletteIndex() {
    return paletteIndex
  },
  get previewing() {
    return previewThreads !== null
  },
  shownThreads: () => shownThreads(),
  setPreview: (next) => setPreview(next),
  selectSlot: (slot) => changePaletteIndex(slot),
  keepThreads: (next) => {
    previewThreads = null
    if (next.some((t, i) => t !== threads[i])) {
      checkpoint()
      threads = next
      saveState()
    }
    updateSelectedColor()
    render()
  },
})
const closeThreadPicker = () => picker.close()

// --- the yarns view (yarns-page.ts): the catalog, and changing a yarn's color

const yarnsPage = createYarnsPage({
  get catalog() {
    return catalog
  },
  set catalog(next) {
    setCatalog(next)
  },
  get threads() {
    return threads
  },
  get colors() {
    return colors
  },
  setColors: (n) => setColors(n),
  recolorThread(slot, color, newStep) {
    if (newStep) checkpoint()
    threads = threads.map((t, i) => (i === slot ? color : t))
    updateSelectedColor()
    render()
    saveState()
  },
  moveSlot: (from, to) => {
    checkpoint()
    reorderSlot(from, to)
    saveState()
  },
  useThread: (slot, color) => {
    checkpoint()
    threads = pickThread(threads, slot, color)
    updateSelectedColor()
    render()
    saveState()
  },
  closed: () => viewClosed('yarns'),
})

const LONG_PRESS_MS = 500
const DRAG_THRESHOLD = 8

/** The palette slot whose button is nearest clientY (gaps and the ends included). */
const slotAtY = (clientY: number) => {
  // where the buttons rest (offsets), not where they are drawn: a sliding one is still moving
  const parentTop = paletteBtns[0].offsetParent?.getBoundingClientRect().top ?? 0
  let nearest = 0
  let best = Number.POSITIVE_INFINITY
  paletteBtns.slice(0, colors).forEach((b, i) => {
    const d = Math.abs(clientY - (parentTop + b.offsetTop + b.offsetHeight / 2))
    if (d < best) {
      best = d
      nearest = i
    }
  })
  return nearest
}

// --- number of colors (2..4): fewer colors hide the last slots (chosen in the yarns and import views)

const updateColorsUI = () => {
  paletteBtns.forEach((btn, i) => (btn.hidden = i >= colors))
  updatePatternInfo()
  if (yarnsPage.isOpen) yarnsPage.refresh()
}

/**
 * Knit with n colors. A held image goes through the pipeline again with a new palette (in the
 * import dialog, which opens if it isn't); drawn stitches of a dropped slot take the kept yarn
 * nearest to theirs.
 */
const setColors = (n: number) => {
  if (n === colors) return
  closeThreadPicker()
  const inDialog = importDialog.isOpen
  // inside the dialog it's part of the import; its Cancel takes it back
  if (!inDialog) checkpoint()
  colors = n
  paletteIndex = Math.min(paletteIndex, n - 1)
  updateColorsUI()
  if (importedImage) {
    if (inDialog) {
      importDialog.rerun(true)
      importDialog.updateStitchControls()
    } else importDialog.open(true)
  } else {
    cells = reduceColors(cells, threads, n)
    updateSelectedColor()
    render()
    saveState()
  }
}

// --- import dialog (import-dialog.ts), over the app's pattern

const importDialog = createImportDialog({
  get width() {
    return width
  },
  set width(v) {
    width = v
  },
  get height() {
    return height
  },
  set height(v) {
    height = v
  },
  get aspect() {
    return aspect
  },
  set aspect(v) {
    aspect = v
  },
  get colors() {
    return colors
  },
  set colors(v) {
    colors = v
  },
  get cells() {
    return cells
  },
  set cells(v) {
    cells = v
  },
  get threads() {
    return threads
  },
  set threads(v) {
    threads = v
  },
  get catalog() {
    return catalog
  },
  get palette() {
    return seenIn
  },
  setPalette: setSeenIn,
  get held() {
    return importedImage
  },
  get live() {
    return (camera.isOn && camera.live) || movie.playing
  },
  opened: () => {
    if (view !== 'picture') setView('picture')
    updateCameraBar()
    // started from the splash's photo: it stays until the import is up
    if (splash.isOpen) {
      splash.hide()
      leaveSplash()
    }
  },
  closed: () => {
    // done or cancelled: the camera goes off, and the movie (the frame it left is the picture)
    stopCountdown()
    camera.stop()
    clearTimeout(movieDetect)
    movie.stop()
    pictureFull.leave()
    updateCameraBar()
    viewClosed('picture')
  },
  showPattern: () => showPattern(),
  setColors: (n) => setColors(n),
  mirrored: (on) => {
    if (camera.isOn && !camera.facesAway) cameraMirror = on
  },
  closeThreadPicker: () => closeThreadPicker(),
  showError: (m) => showError(m),
  drawPattern: (context, t) => drawPattern(context, t),
})

/** The picture, the camera or the movie alone on the whole screen. */
const pictureFull = createFullscreen(importDialog.el.querySelector<HTMLElement>('.dialog')!, 'pictureFullBtn', (m) =>
  showError(m),
)

// ---- views: drawing, and full-page views over it, opened from the right toolbar ----

type ViewId = 'draw' | 'picture' | 'library' | 'machine' | 'yarns' | 'play'
const VIEWS: ViewId[] = ['draw', 'picture', 'library', 'machine', 'yarns', 'play']
let view: ViewId = 'draw'

/** Home: the library (read only); drawing on a pattern is a view of its own, opened with Edit. */
const HOME: ViewId = 'library'
/** Where a view's back button (or Escape, or Cancel) goes: the view it was opened from. */
let returnTo: ViewId = HOME

const viewFromUrl = (): ViewId => {
  const v = new URLSearchParams(location.search).get('view')
  // send and memory were the machine page's two tabs
  if (v === 'send' || v === 'memory') return 'machine'
  // the picture view was Import
  if (v === 'import') return 'picture'
  return v && VIEWS.includes(v as ViewId) ? (v as ViewId) : HOME
}

/** The toolbar button of the open view lit; the machine's two views share the plug. */
const updateViewButtons = () => {
  importViewBtn.classList.toggle('open', view === 'picture')
  serialBtn.classList.toggle('open', view === 'machine')
  $('yarnsBtn').classList.toggle('open', view === 'yarns')
  $('playBtn').classList.toggle('open', view === 'play')
  document.body.dataset.view = view
  // the palette or the catalog may have changed in another view
  if (view === 'draw') {
    updateSelectedColor()
    render()
  } else {
    drawPalette.close()
    if (seenIn !== PICTURE) render()
  }
}

/** The view in the address (?view=…); `push` adds a Back step. */
const writeViewUrl = (push: boolean) => {
  const url = new URL(location.href)
  if (view === HOME) url.searchParams.delete('view')
  else url.searchParams.set('view', view)
  if (url.href === location.href) return
  if (push) history.pushState(null, '', url)
  else history.replaceState(null, '', url)
}

/**
 * Switch views. Leaving the import keeps it (as Done; its Cancel takes it back). The import view
 * needs a picture (held, or shown as it is): without one, it's the drawing (the import button opens
 * the file picker instead).
 */
/** Edit alone: the pattern and the rail. The whole page, as what floats over it (the colors, the messages) is all over it. */
const drawFull = createFullscreen(document.documentElement, 'drawFullBtn', (m) => showError(m))

const setView = (next: ViewId, push = true, yarn: string | null = null) => {
  // nothing to edit (an old address, or its pattern is gone): home
  if (next === 'draw' && current === null) next = HOME
  if (next === view) {
    writeViewUrl(false)
    return
  }
  const prev = view
  if (prev === 'draw') drawFull.leave()
  // a view opened from home or from drawing goes back there
  if ((prev === 'library' || prev === 'draw') && next !== 'library' && next !== 'draw') returnTo = prev
  // set first: closing the old view reports back, and must not switch again
  view = next
  if (prev === 'picture' && importDialog.isOpen) {
    // left for another view: the picture is kept as a new pattern (nothing is replaced unasked), but
    // not a movie still playing: no frame was chosen
    if (importDialog.indexed || (importedImage && !importedImage.sample && !movie.playing)) finishImport()
    else cancelImport()
  }
  if (prev === 'machine') machinePage.close()
  if (prev === 'library') libraryView.close()
  if (prev === 'yarns') yarnsPage.close()
  if (prev === 'play') playView.close()
  closeThreadPicker()
  // no picture yet: the sample, and where to get one from
  if (next === 'picture' && !importDialog.isOpen) importedImage ? importDialog.open(false) : openSample()
  if (next === 'machine') machinePage.open(machine)
  if (next === 'library') libraryView.open()
  if (next === 'yarns') yarnsPage.open(yarn)
  if (next === 'play') playView.open()
  updateViewButtons()
  writeViewUrl(push)
}

/** A view closed by itself (its back button, Cancel or Escape): back where it was opened from. */
const viewClosed = (id: ViewId) => {
  if (view !== id) return
  // drawing is under every view: closed, a view shows it; home opens over it again
  view = 'draw'
  if (returnTo === HOME) setView(HOME)
  else {
    updateViewButtons()
    writeViewUrl(true)
  }
}

/**
 * Import: the canvas leaves its pattern (kept as it was) and becomes a new one in the library,
 * named after the picture, in the yarns it was shown in.
 */
const finishImport = () => {
  importing = false
  // imported: home, on it
  returnTo = HOME
  setCurrent(null)
  paletteIndex = Math.min(paletteIndex, colors - 1)
  updateColorsUI()
  // the picture is let go: the stitches are the pattern now (Import picks a new one)
  importedImage = null
  showSize()
  showPattern()
  // kept now (not after the usual pause): closed, the import goes home, which shows its pattern
  keepInLibrary(true)
  // editing starts from it: undo doesn't go back to the canvas before
  undoHistory.clear()
  updateHistoryUI()
  importDialog.close()
}

/** Take back the import (or the change that opened the dialog). */
const cancelImport = () => {
  importedImage = null
  importDialog.close()
  // back to the canvas before it, which is kept already
  const before = importing ? undoHistory.drop() : null
  importing = false
  if (before) {
    restore(before)
    cancelSave()
  }
  updateHistoryUI()
}

/** Move a slot to another position: same image, different slot numbers (what the machine gets). */
const reorderSlot = (from: number, to: number) => {
  const moved = moveSlot({ cells, threads }, from, to)
  cells = moved.cells
  threads = moved.threads
  paletteIndex = moved.newSlotOf[paletteIndex]
  // the image colors follow their slots
  if (importedImage) {
    const colors: ImageColors = []
    importedImage.colors.forEach((c, old) => (colors[moved.newSlotOf[old]] = c))
    importedImage.colors = colors
  }
  updateSelectedColor()
  render()
}

/** How long a color takes to slide to its new place while another is dragged. */
const SLIDE_MS = 300

/**
 * After the color of slot `from` moved to `to`: the ones in between slide one place, from where
 * they were (the dragged one follows the pointer).
 */
const slidePalette = (from: number, to: number) => {
  const step = to > from ? 1 : -1
  for (let i = from; i !== to; i += step) {
    const dy = paletteBtns[i + step].offsetTop - paletteBtns[i].offsetTop
    paletteBtns[i].animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], {
      duration: SLIDE_MS,
      easing: 'ease-out',
    })
  }
}

/**
 * Click selects the slot, drag moves it to another position, right click or long press opens
 * the picker for it. A drag ends where it's let go; Escape, or losing the pointer (another window,
 * another finger, a release that never came), puts the colors back as they were.
 */
const setupPaletteButton = (btn: HTMLElement, slot: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let suppressClick = false
  let drag: {
    pointerId: number
    startX: number
    startY: number
    at: number
    active: boolean
    before?: Snapshot
    /** The color under the pointer, while its place stays faded in the rail. */
    ghost?: HTMLElement
    /** From the pointer to the ghost's top left (it follows the pointer both ways). */
    offsetX?: number
    offsetY?: number
  } | null = null
  btn.addEventListener('click', (e) => {
    if (suppressClick) {
      // the click that ends a long press or a drag
      suppressClick = false
      e.stopPropagation()
      return
    }
    changePaletteIndex(slot)
  })
  btn.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (!drag?.active) chooseYarn(slot)
  })
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    // one still going on: its release never came
    endDrag(false)
    suppressClick = false
    drag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, at: slot, active: false }
    btn.setPointerCapture(e.pointerId)
    if (e.pointerType !== 'mouse')
      timer = setTimeout(() => {
        suppressClick = true
        drag = null
        chooseYarn(slot)
      }, LONG_PRESS_MS)
  })
  btn.addEventListener('pointermove', (e) => {
    if (drag?.pointerId !== e.pointerId) return
    // let go where it wasn't heard
    if (!e.buttons) return endDrag(false)
    if (!drag.active) {
      if (Math.abs(e.clientY - drag.startY) < DRAG_THRESHOLD) return
      drag.active = true
      drag.before = snapshot()
      clearTimeout(timer)
      closeThreadPicker()
      // the dragged color is the one drawn with (it follows it as it moves)
      changePaletteIndex(drag.at)
      paletteBtns[drag.at].classList.add('dragging')
      $('colorBar').classList.add('reordering')
      const r = btn.getBoundingClientRect()
      const ghost = document.createElement('div')
      ghost.className = 'paletteGhost'
      Object.assign(ghost.style, {
        left: `${r.left}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
        backgroundColor: shownThreads()[drag.at],
      })
      document.body.append(ghost)
      drag.ghost = ghost
      drag.offsetX = r.left - drag.startX
      drag.offsetY = r.top - drag.startY
    }
    drag.ghost!.style.left = `${e.clientX + drag.offsetX!}px`
    drag.ghost!.style.top = `${e.clientY + drag.offsetY!}px`
    const to = slotAtY(e.clientY)
    if (to === drag.at) return
    paletteBtns[drag.at].classList.remove('dragging')
    reorderSlot(drag.at, to)
    slidePalette(drag.at, to)
    drag.at = to
    paletteBtns[to].classList.add('dragging')
  })
  /** The drag is over: kept as it is (one undo step), or the colors back as they were. */
  const endDrag = (keep: boolean) => {
    clearTimeout(timer)
    const ended = drag
    // first: letting the pointer go ends it again
    drag = null
    if (!ended?.active) return
    paletteBtns[ended.at].classList.remove('dragging')
    ended.ghost?.remove()
    $('colorBar').classList.remove('reordering')
    // the click of the release, wherever it comes
    suppressClick = true
    if (ended.at === slot) return
    if (keep) {
      undoHistory.push(ended.before!)
      updateHistoryUI()
      saveState()
    } else {
      restore(ended.before!)
      changePaletteIndex(slot)
    }
  }
  const ended = (keep: boolean) => (e: PointerEvent) => {
    if (drag?.pointerId === e.pointerId) endDrag(keep)
  }
  btn.addEventListener('pointerup', ended(true))
  btn.addEventListener('pointercancel', ended(false))
  btn.addEventListener('lostpointercapture', ended(false))
  window.addEventListener('blur', () => endDrag(false))
  // caught first: while dragging, no key does anything else
  window.addEventListener(
    'keydown',
    (e) => {
      if (!drag?.active) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.key === 'Escape') endDrag(false)
    },
    true,
  )
}

// --- size pane (size-pane.ts): width, height and crop, one undo step

const sizePane = createSizePane({
  get width() {
    return width
  },
  get height() {
    return height
  },
  get cells() {
    return cells
  },
  get held() {
    return importedImage
  },
  setCanvasSize: (w, h, from) => setCanvasSize(w, h, from),
  closeThreadPicker: () => closeThreadPicker(),
  snapshot: () => snapshot(),
  committed: (before) => {
    undoHistory.push(before)
    updateHistoryUI()
    saveState()
  },
})

const init = () => {
  // machine selection, on the machine page
  for (const pick of document.querySelectorAll<HTMLSelectElement>('select.machinePick')) {
    pick.innerHTML = machines.map((m) => `<option value="${m.id}">${m.name}</option>`).join('')
    pick.addEventListener('change', () => {
      if (pick.value !== machine.id) changeMachine(pick.value)
    })
  }
  updateMachineUI()
  exportBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    toggleExportMenu()
  })
  $('drawBackBtn').addEventListener('click', () => setView(HOME))
  $('playBtn').addEventListener('click', () => setView('play'))
  backupFile.addEventListener('change', importBackup)
  exportMenu.addEventListener('click', (e) => {
    e.stopPropagation()
    const li = (e.target as HTMLElement).closest('li')
    if (!li || li.ariaDisabled === 'true') return
    toggleExportMenu(false)
    EXPORT_ACTIONS[li.dataset.action!]?.()
  })
  backupBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    toggleBackupMenu()
  })
  backupMenu.addEventListener('click', (e) => {
    e.stopPropagation()
    const li = (e.target as HTMLElement).closest('li')
    if (!li || li.ariaDisabled === 'true') return
    toggleBackupMenu(false)
    EXPORT_ACTIONS[li.dataset.action!]?.()
  })
  brushMenu.innerHTML = BRUSH_SIZES.map((n) => `<button data-size="${n}">${n}</button>`).join('')
  const mac = /Mac|iPhone|iPad/.test(navigator.userAgent)
  undoBtn.dataset.tooltip = `Undo (${mac ? '⌘Z' : 'Ctrl+Z'})`
  redoBtn.dataset.tooltip = `Redo (${mac ? '⇧⌘Z' : 'Ctrl+Shift+Z'})`
  undoBtn.addEventListener('click', () => stepHistory(false))
  redoBtn.addEventListener('click', () => stepHistory(true))
  updateHistoryUI()
  pencilBtn.addEventListener('click', () => setTool('pencil'))
  fillBtn.addEventListener('click', () => setTool('fill'))
  brushSizeBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    toggleBrushMenu()
  })
  brushMenu.addEventListener('click', (e) => {
    e.stopPropagation()
    const b = (e.target as HTMLElement).closest('button')
    if (!b) return
    setBrushSize(Number(b.dataset.size))
    toggleBrushMenu(false)
  })
  menuKeys(exportMenu, 'li')
  menuKeys(backupMenu, 'li')
  menuKeys(brushMenu, 'button')
  updateColorsUI()
  // the default: a new pattern (nothing is replaced unasked)
  importDoneBtn.addEventListener('click', () => finishImport())
  $('importCancelBtn').addEventListener('click', cancelImport)
  // a stroke ends wherever the button is released
  window.addEventListener('mouseup', handleCanvasMouseUp)
  updateToolUI()
  // toolbar buttons don't keep the focus when clicked: no focus ring, and Space or Enter later
  // doesn't press the last one again (fields in the panes still take it)
  for (const bar of document.querySelectorAll<HTMLElement>('.toolbar, .appBar'))
    bar.addEventListener('mousedown', (e) => {
      const t = e.target as HTMLElement
      if (t.closest('button') && !t.closest('input, select, textarea')) e.preventDefault()
    })

  document.addEventListener('click', () => {
    toggleBrushMenu(false)
    toggleExportMenu(false)
    toggleBackupMenu(false)
    picker.clickOutside()
  })
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    // the splash: home
    if (splash.isOpen) {
      splash.hide()
      leaveSplash()
      return
    }
    if (machinePage.isOpen) {
      machinePage.close()
      return
    }
    if (playView.isOpen) {
      // held down, it goes back once
      if (!e.repeat) playView.onEscape()
      return
    }
    if (yarnsPage.isOpen) {
      yarnsPage.close()
      return
    }
    if (importDialog.isOpen) {
      if (pictureFull.escaped()) return
      cancelImport()
      return
    }
    if (drawFull.escaped()) return
    toggleBrushMenu(false)
    toggleExportMenu(false)
    toggleBackupMenu(false)
    // first Escape leaves the yarn editor, the next one closes the picker
    if (sizePane.isOpen) sizePane.close()
    else picker.escape()
  })
  updateSerialBtn()

  if (navigator.serial) {
    tryConnectSerial()
  }

  updateSelectedColor()
  setCanvasSize(width, height)

  const resizeObserver = new ResizeObserver(onResize)
  resizeObserver.observe(canvas, { box: 'content-box' })
  // the window or the bars changed: fit the pattern again
  new ResizeObserver(layoutCanvas).observe(workspace)
  bindZoomAndPan()
  window.addEventListener(
    'keyup',
    (e) => {
      if (e.code !== 'Space' || !spaceDown) return
      e.preventDefault()
      setSpaceDown(false)
    },
    true,
  )
  $('toastClose').addEventListener('click', hideToast)

  canvas.addEventListener('mousedown', handleCanvasMouseDown, false)
  canvas.addEventListener('mouseup', handleCanvasMouseUp, false)
  canvas.addEventListener('mousemove', handleCanvasMouseMove, false)
  canvas.addEventListener('mouseenter', handleCanvasMouseEnter, false)
  canvas.addEventListener('mouseleave', handleCanvasMouseLeave, false)
  // no browser menu on the drawing (a right click there is a slip, not a request)
  workspace.addEventListener('contextmenu', (e) => e.preventDefault())

  filepicker.addEventListener('change', handleFileChange)
  serialBtn.addEventListener('click', onSerialClick)
  // the yarns view opens at the yarn being drawn with
  $('yarnsBtn').addEventListener('click', () => setView('yarns', true, threads[paletteIndex]))
  $('homeYarnsBtn').addEventListener('click', () => setView('yarns'))
  // a picture held from the last import: back to its dialog; otherwise straight to picking one
  // always a new picture: pick it, then its import view
  importViewBtn.addEventListener('click', () => setView('picture'))
  mountStitchMenu($('yarnsStitch'))
  // every bar's ? (Play's is its own: it depends on the game)
  mountKeysHelp($('homeKeys'), () => KEYS_HELP.LIBRARY)
  mountKeysHelp($('importKeys'), () => KEYS_HELP.PICTURE)
  mountKeysHelp($('drawKeys'), () => KEYS_HELP.EDIT)
  mountKeysHelp($('yarnsKeys'), () => KEYS_HELP.YARNS)
  mountKeysHelp($('machineKeys'), () => KEYS_HELP.MACHINE)
  // where the picture comes from: the header's File | Camera, or the two buttons under the sample
  importDialog.el.addEventListener('click', (e) => {
    const source = (e.target as HTMLElement).closest<HTMLElement>('[data-source]')?.dataset.source
    if (source === 'file') filepicker.click()
    else if (source === 'camera' && !camera.isOn) openCamera()
  })
  cameraSnapBtn.addEventListener('click', cameraSnap)
  cameraTimerBtn.addEventListener('click', () => {
    cameraTimer = !cameraTimer
    localStorage.setItem(CAMERA_TIMER_KEY, cameraTimer ? '1' : '0')
    if (!cameraTimer) stopCountdown()
    updateCameraBar()
  })
  cameraPick.addEventListener('change', () => openCamera(cameraPick.value))
  moviePlayBtn.addEventListener('click', () => (movie.playing ? movie.pause() : movie.play()))
  $('movieBackBtn').addEventListener('click', () => movie.step(-1))
  $('movieNextBtn').addEventListener('click', () => movie.step(1))
  movieRange.addEventListener('input', () => movie.seek(Number(movieRange.value)))
  // an image dropped on the import view (or on the drawing) is imported
  for (const target of [importDialog.el, document.body]) {
    target.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    })
  }
  document.body.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files[0]
    if (!file) return
    // whatever it is, the browser doesn't open it in place of the app
    e.preventDefault()
    if (!isPicture(file) && !isMovie(file)) {
      showError(`${file.name} is not a picture or a movie`)
      return
    }
    if (splash.isOpen) {
      splash.hide()
      leaveSplash()
    }
    importFile(file)
  })
  // Back and Forward move between views; the pattern stays as it is
  window.addEventListener('popstate', () => {
    setView(viewFromUrl(), false)
    // Play has a level of its own: the games, a game
    playView.historyMoved()
  })
  window.addEventListener('hashchange', openPastedLink)
  paletteBtns.forEach(setupPaletteButton)

  /** S, P and ?, in every view that has them: the stitch panel, the palettes and the keys, open or closed; in Edit, R: the size. */
  const toggleLook = (e: KeyboardEvent) => {
    // ? by what it types: where it is, and with which other keys, depends on the keyboard
    const help = e.key === '?'
    const pick = help
      ? '.keysHelp > button'
      : { KeyS: '.stitchPick > button', KeyP: '.palettePick > button', KeyR: '#sizeBtn' }[e.code]
    if (!pick || asking() || splash.isOpen) return false
    if (!help && (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)) return false
    if ((e.target as HTMLElement).matches('input:not([type=range]), textarea, select')) return false
    const bar = view === 'draw' ? $('appBar') : document.querySelector('.modal.view:not([hidden]) .viewBar')
    const button = bar?.querySelector<HTMLElement>(pick)
    if (!button?.getClientRects().length) return false
    e.preventDefault()
    if (e.repeat) return true
    const open = button.classList.contains('open')
    closeMenus()
    if (!open) button.click()
    return true
  }

  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (toggleLook(e) || movieKey(e)) return
      if (
        view === 'picture' &&
        e.code === 'KeyF' &&
        !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || asking()) &&
        !(e.target as HTMLElement).matches('input:not([type=range]), select')
      ) {
        e.preventDefault()
        pictureFull.toggle()
        return
      }
      if (e.target instanceof HTMLInputElement) return
      // the game has the keys
      if (view === 'play') return
      // the camera: Space snaps (and goes live again)
      if (
        view === 'picture' &&
        camera.isOn &&
        e.code === 'Space' &&
        !asking() &&
        !(e.target instanceof HTMLSelectElement)
      ) {
        e.preventDefault()
        cameraSnap()
        return
      }
      // Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redo
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyZ' || e.code === 'KeyY')) {
        e.preventDefault()
        stepHistory(e.code === 'KeyY' || e.shiftKey)
        return
      }
      if (asking() || view !== 'draw') return
      // zoom: + and − (with or without Ctrl/⌘, instead of the browser's zoom), 0 fits
      if (['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(e.code)) {
        e.preventDefault()
        if (e.code === 'Digit0' || e.code === 'Numpad0') fitView()
        else zoomTo(e.code === 'Equal' || e.code === 'NumpadAdd' ? zoom * ZOOM_STEP : zoom / ZOOM_STEP)
        return
      }
      if (e.code === 'Space') {
        // held: drag to pan (and no button pressed by it)
        e.preventDefault()
        if (!spaceDown) setSpaceDown(true)
        return
      }
      const digit = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code)
      if (digit !== -1 && digit < colors) {
        // Shift: its yarns to pick from (again: closed)
        if (!e.shiftKey) changePaletteIndex(digit)
        else if (paletteBtns[digit].classList.contains('open')) closeThreadPicker()
        else {
          closeMenus()
          chooseYarn(digit)
        }
      } else if (e.code === 'KeyB') setTool('pencil')
      // F alone is Fill here
      else if (e.code === 'KeyF' && e.shiftKey) {
        e.preventDefault()
        if (!e.repeat) drawFull.toggle()
      } else if (e.code === 'KeyF') setTool('fill')
      else if (e.code === 'BracketLeft') stepBrushSize(-1)
      else if (e.code === 'BracketRight') stepBrushSize(1)
    },
    true,
  )

  start()
  // a reload keeps the view (not the import: its picture isn't kept)
  setView(viewFromUrl(), false)
  writeViewUrl(false)
}

const onResize = () => {
  updateCursorSize()
  drawKnit()
}

init()

/** Show the page (hidden by the inline style) once the fonts are in, or after 1.5s at most. */
Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]).then(() =>
  requestAnimationFrame(() => document.body.classList.add('ready')),
)
