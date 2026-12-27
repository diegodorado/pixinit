// The import view: one preview on the left, the picture (after the transform and the preprocess)
// or the stitches knitted, and the controls on the right: Transform (zoom, pan, rotation) and
// Preprocess (the image steps: turned on or off, reordered, each with a knob), both folded; then
// the stitches: size, stitch ratio, how many colors, the dithering, the outline and the cleanup.
// What it's knitted in (its own colors, yarns of the catalog, a palette) is picked in the bar; the
// pattern keeps those colors, in the catalog or not. Opened by every import; everything in it is one undo step, which Cancel (in the app)
// takes back.
import {
  type Held,
  type Indexed,
  needsDetection,
  pipelineCells,
  drawView,
  pipelineImage,
  sharpImage,
  saveSettings,
  sourceRect,
} from './import-image.ts'
import { DITHER_INFO, DITHER_METHODS, type DitherMethod } from './dither.ts'
import { KnitRenderer } from './knit-render.ts'
import { MAX_ASPECT, MAX_HEIGHT, MAX_WIDTH, MIN_ASPECT, MIN_SIZE, oklabToHex, toRgba } from './pattern.ts'
import { mountPaletteMenu } from './palette-menu.ts'
import { findPalette, type Palette, PICTURE, picturePalettes, pictureThreads } from './palettes.ts'
import {
  CLEANUP_KNOB,
  DITHER_STRENGTH_KNOB,
  IMAGE_STEP_INFO,
  type ImageStepId,
  isOn,
  type Knob,
  mirrorView,
  NO_VIEW,
  OUTLINE_KNOB,
  panBy,
  type PipelineSettings,
  validOrder,
  type View,
  VIEW_INFO,
  withStep,
  workSize,
  coverBox,
} from './pipeline.ts'
import { mountHoverMenu } from './hover-menu.ts'
import { SIZE_PRESETS } from './size-pane.ts'
import { $, clamp, getContext } from './util.ts'

/** What the dialog reads and changes of the app: the pattern on the canvas, and a few of its actions. */
export interface ImportHost {
  width: number
  height: number
  aspect: number
  colors: number
  cells: Uint8Array
  threads: string[]
  readonly catalog: string[]
  /** The picture being imported. */
  readonly held: Held | null
  /** The picture is the camera's, live, or a movie playing. */
  readonly live: boolean
  /** The dialog opened (the app shows its view) or closed by itself (back to drawing). */
  opened(): void
  closed(): void
  showPattern(): void
  setColors(n: number): void
  /** The Mirror switch was turned, on this picture. */
  mirrored(on: boolean): void
  closeThreadPicker(): void
  /** Shown until closed. */
  showError(message: string): void
  drawPattern(context: CanvasRenderingContext2D, threads: string[]): void
}

/** The sizes in the Presets menu, by their shape in stitches. */
const SHAPES: { title: string; sizes: [number, number][] }[] = [
  { title: 'Square', sizes: SIZE_PRESETS.map((n) => [n, n]) },
  { title: '3 × 2', sizes: [32, 48, 64, 96, 128].map((h) => [(h * 3) / 2, h]) },
  { title: '4 × 2', sizes: [32, 48, 64, 96].map((h) => [h * 2, h]) },
]

export function createImportDialog(app: ImportHost) {
  // ---- what the picture is knitted in ----

  /** A picture that already is a pattern shown (see openIndexed), and its palette: not remembered. */
  let shown: Indexed | null = null
  let shownPalette = PICTURE

  /** The picture's color for each slot. */
  const pictureColors = () => {
    const of = indexed && shown ? shown.colors : (app.held?.colors ?? []).map((c) => c && oklabToHex(c))
    return Array.from({ length: app.colors }, (_, slot) => of[slot] ?? null)
  }
  const palettes = () => picturePalettes(pictureColors(), app.catalog)
  const keptPalette = () => (indexed ? shownPalette : (app.held?.settings.palette ?? PICTURE))

  /** The yarns of a palette (the one kept) on the picture's colors. */
  const wearPalette = (p: Palette = findPalette(palettes(), keptPalette())) => {
    app.threads = pictureThreads(pictureColors(), p, app.catalog)
  }

  const paletteMenu = mountPaletteMenu($('importPalette'), 'What it is knitted in', {
    groups: palettes,
    kept: keptPalette,
    // it's the stitches that change
    opening: () => {
      if (mode === 'picture' && !indexed) switchMode('knit')
    },
    preview: (p) => {
      wearPalette(p)
      repaintYarns()
    },
    keep: (p) => {
      if (indexed) shownPalette = p.id
      else if (app.held) {
        app.held.settings = { ...app.held.settings, palette: p.id }
        saveSettings(app.held)
      }
      wearPalette(p)
      repaintYarns()
    },
  })

  /** The preview again: in other yarns, or at another size. */
  const repaintYarns = () => {
    if (indexed) {
      paintKnitPreview()
      paintOriginal()
    } else renderImportPreview()
  }

  /**
   * Redraw the pattern from the held image; a new palette (and yarns) if `repalette`. While the
   * import dialog is open only its previews change: the app shows the result on Done.
   */
  const rerunPipeline = (repalette: boolean) => {
    const held = app.held
    if (!held) return
    app.cells = pipelineCells(held, app, app.catalog, repalette).cells
    if (repalette) wearPalette()
    if (importModal.hidden) app.showPattern()
    else {
      // other colors: the palettes made from them follow
      if (repalette) paletteMenu.refresh()
      renderImportPreview()
    }
  }

  /** Find the person and the face once, when Background is turned on; then redraw. */
  const ensureDetection = async () => {
    const held = app.held
    if (!held || held.detection || held.detectionNote === 'loading' || !needsDetection(held.settings)) return
    held.detectionNote = 'loading'
    updateImportControls()
    try {
      const { detect } = await import('./portrait-detect.ts')
      const detection = await detect(held.image)
      held.detection = detection
      held.detectionNote = undefined
    } catch (e) {
      held.detectionNote = 'could not load the models'
      app.showError(`Person detection: ${(e as Error).message}`)
    }
    if (app.held === held) {
      updateImportControls()
      rerunPipeline(true)
    }
  }

  const importModal = $('importModal')
  const importPreview = $<HTMLCanvasElement>('importPreview')
  const stepPreview = $<HTMLCanvasElement>('stepPreview')
  const previewModes = $('previewModes')
  const mirrorModes = $('mirrorModes')
  const stepsSummary = $('stepsSummary')
  const stepList = $('stepList')
  const viewList = $('viewList')
  const viewSummary = $('viewSummary')
  const imageControls = $('imageControls')
  const stitchControls = $('stitchControls')

  /** What the preview shows: the picture after the preprocess, or the stitches knitted. */
  let mode: 'picture' | 'knit' = 'knit'

  /** Knobs that only change how the same yarns go on the stitches: no new palette. */
  const STITCH_ONLY: (keyof PipelineSettings)[] = [DITHER_STRENGTH_KNOB.key, OUTLINE_KNOB.key]

  const formatKnob = (value: number, step: number) => (step >= 1 ? `${value}` : value.toFixed(2))

  const knobInput = (k: Knob) =>
    `<input type="range" data-knob="${k.key}" min="${k.min}" max="${k.max}" step="${k.step}" /><span class="value"></span>`

  /** The CSS size that fits the preview area, keeping `ratio` (width / height on screen). */
  const fitPreview = (ratio: number) => {
    const area = importPreview.parentElement!
    const boxW = Math.max(200, area.clientWidth)
    const boxH = Math.max(200, area.clientHeight)
    const w = Math.min(boxW, boxH * ratio)
    return { w, h: w / ratio }
  }

  /** The stitches' size on screen: as large as the preview area lets them be. */
  const knitSize = () => fitPreview(app.width / (app.height * app.aspect))

  /**
   * Paint the picture preview: the part of it that becomes the pattern (`box`) as large as the
   * stitches are, where they are, so switching keeps the size; the rest goes on around it, as far
   * as the preview area does.
   */
  const paintPicture = (rgba: ArrayLike<number>, W: number, H: number, box: typeof frame.box) => {
    frame = { W, H, box }
    stepPreview.width = W
    stepPreview.height = H
    const image = new ImageData(W, H)
    image.data.set(rgba)
    getContext(stepPreview).putImageData(image, 0, 0)
    const knit = knitSize()
    // a photo is sharp already; pixels stay pixels
    stepPreview.style.imageRendering = app.held?.pixelated ? 'pixelated' : 'auto'
    stepPreview.style.width = `${(knit.w * W) / box.w}px`
    stepPreview.style.height = `${(knit.h * H) / box.h}px`
  }

  /** Screen pixels per pixel of the work image, its `boxW` across shown as wide as the stitches. */
  const screenScale = (boxW: number) => Math.max(1, (knitSize().w * (window.devicePixelRatio || 1)) / boxW)

  /** The stitches knitted, as on the drawing canvas (same shader), at the preview's size. */
  const importKnit = new KnitRenderer(importPreview)
  const importPattern = document.createElement('canvas')
  const paintKnitPreview = () => {
    importPattern.width = app.width
    importPattern.height = app.height
    app.drawPattern(getContext(importPattern), app.threads)
    const fit = knitSize()
    importPreview.style.width = `${fit.w}px`
    importPreview.style.height = `${fit.h}px`
    importKnit.draw(importPattern, fit.w, fit.h)
  }

  // ---- a new picture: shown as it is for a moment, then fading into the stitches ----

  const originalPreview = $<HTMLCanvasElement>('originalPreview')
  /** The picture alone, before the fade. */
  const INTRO_HOLD_MS = 500
  /** The fade into the stitches (its length is the CSS transition's). */
  const INTRO_FADE_MS = 2000
  let introTimer: ReturnType<typeof setTimeout> | undefined
  /** The picture alone is shown: the switch says Image, until the fade slides it to Knitted. */
  let introHold = false
  /** The last press ended the intro. */
  let introCut = false

  /** The picture as it is (transformed, not filtered), framed as the stitches are, over them. */
  const paintOriginal = () => {
    if (originalPreview.hidden) return
    originalPreview.style.width = importPreview.style.width
    originalPreview.style.height = importPreview.style.height
    const held = app.held
    // pixels stay pixels
    originalPreview.style.imageRendering = indexed || held?.pixelated ? 'pixelated' : 'auto'
    if (indexed && shown) {
      const image = new ImageData(shown.width, shown.height)
      toRgba(shown.cells, shown.colors, image.data)
      originalPreview.width = shown.width
      originalPreview.height = shown.height
      getContext(originalPreview).putImageData(image, 0, 0)
      return
    }
    if (!held) return
    const { rgba, W, H, box, view } = pipelineImage(held, app, 'view')
    if (held.pixelated) {
      const image = new ImageData(W, H)
      image.data.set(rgba)
      originalPreview.width = W
      originalPreview.height = H
      getContext(originalPreview).putImageData(image, 0, 0)
      return
    }
    // from the picture itself, at the screen's resolution
    const k = screenScale(box.w)
    originalPreview.width = Math.round(box.w * k)
    originalPreview.height = Math.round(box.h * k)
    drawView(getContext(originalPreview), held, view, k, box.x, box.y)
  }

  const endIntro = () => {
    clearTimeout(introTimer)
    if (originalPreview.hidden) return
    originalPreview.hidden = true
    originalPreview.classList.remove('fading')
    previewModes.classList.remove('paced')
    introHold = false
    showMode()
  }

  /** The preview's switch slides in `ms` from now on, as what it shows changes (its styles applied as they are). */
  const paceSwitch = (ms: number) => {
    previewModes.style.setProperty('--pace', `${ms}ms`)
    previewModes.classList.add('paced')
    previewModes.getBoundingClientRect()
  }

  /** A new picture came in: the knitted preview starts as the picture, and fades into stitches. */
  const introduce = () => {
    endIntro()
    endMorph()
    // it ends knitted, whatever was shown last
    if (mode !== 'knit') {
      mode = 'knit'
      if (!indexed) renderImportPreview()
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    originalPreview.hidden = false
    paintOriginal()
    // the switch at Image, at once; then it slides with the fade
    introHold = true
    paceSwitch(0)
    showMode()
    introTimer = setTimeout(() => {
      introHold = false
      paceSwitch(INTRO_FADE_MS)
      showMode()
      originalPreview.classList.add('fading')
      introTimer = setTimeout(endIntro, INTRO_FADE_MS)
    }, INTRO_HOLD_MS)
  }

  // ---- the preview switched: one view turns into the other ----

  const MORPH_MS = 700
  /** The picture's and the stitches' animations, from the stitches to the picture (or played back). */
  let morph: Animation[] = []
  /** The picture as last painted: its size, and the part of it that becomes the pattern. */
  let frame = { W: 1, H: 1, box: { x: 0, y: 0, w: 1, h: 1 } }

  const canMorph = () => !indexed && !matchMedia('(prefers-reduced-motion: reduce)').matches

  const endMorph = () => {
    previewModes.classList.remove('paced')
    const ended = morph
    morph = []
    for (const a of ended) a.cancel()
    if (ended.length) showMode()
  }

  /**
   * The mode was switched (and its view painted): the stitches fade over their place in the
   * picture, and what they leave out opens around them; or all that backwards.
   * Switched again on the way, it turns around where it is.
   */
  const morphPreview = () => {
    if (morph.length) {
      for (const a of morph) a.reverse()
      return
    }
    if (!canMorph()) return
    paintKnitPreview()
    const { W, H, box } = frame
    const size = (c: HTMLCanvasElement) => ({
      w: Number.parseFloat(c.style.width),
      h: Number.parseFloat(c.style.height),
    })
    const picture = size(stepPreview)
    // the pattern's part, on the picture as shown: its middle (from the picture's) and its scale
    const x = ((box.x + box.w / 2) / W - 0.5) * picture.w
    const y = ((box.y + box.h / 2) / H - 0.5) * picture.h
    const scale = size(importPreview).w / ((box.w / W) * picture.w)
    const inset = [box.y / H, 1 - (box.x + box.w) / W, 1 - (box.y + box.h) / H, box.x / W]
    const timing: KeyframeAnimationOptions = { duration: MORPH_MS, easing: 'ease-in-out', fill: 'both' }
    morph = [
      stepPreview.animate(
        [
          {
            transform: `translate(${-x * scale}px, ${-y * scale}px) scale(${scale})`,
            clipPath: `inset(${inset.map((v) => `${v * 100}%`).join(' ')})`,
          },
          { transform: 'translate(0px, 0px) scale(1)', clipPath: 'inset(0% 0% 0% 0%)' },
        ],
        timing,
      ),
      importPreview.animate(
        [
          { transform: 'translate(0px, 0px) scale(1)', opacity: 1 },
          { transform: `translate(${x}px, ${y}px) scale(${1 / scale})`, opacity: 0 },
        ],
        timing,
      ),
    ]
    if (mode === 'knit') for (const a of morph) a.reverse()
    morph[0].onfinish = endMorph
    showMode()
  }

  /** The preview mode's buttons and canvas. */
  const showMode = () => {
    const picture = mode === 'picture' && !indexed
    const side = picture || introHold ? 'picture' : 'knit'
    for (const b of previewModes.querySelectorAll<HTMLElement>('[data-mode]'))
      b.classList.toggle('selected', b.dataset.mode === side)
    previewModes.querySelector<HTMLElement>('.toggle')!.dataset.on = side
    previewModes.hidden = indexed
    // turning one into the other: both, one over the other
    const both = morph.length > 0
    importPreview.parentElement!.classList.toggle('morphing', both)
    stepPreview.hidden = !picture && !both
    importPreview.hidden = picture && !both
  }

  /** The preview: the picture, or the stitches knitted. */
  const renderImportPreview = () => {
    const held = app.held
    if (!held) return
    showMode()
    if (mode === 'knit') {
      paintKnitPreview()
      // fading in: the picture over it follows (a camera frame, a resized window)
      paintOriginal()
      return
    }
    endIntro()
    const worked = pipelineImage(held, app)
    if (held.pixelated) paintPicture(worked.rgba, worked.W, worked.H, worked.box)
    else {
      const k = Math.min(
        screenScale(worked.box.w),
        (app.live ? MAX_SHOWN_LIVE : MAX_SHOWN) / Math.max(worked.W, worked.H),
      )
      const { data, width: W, height: H } = sharpImage(held, worked, k)
      const { x, y, w, h } = worked.box
      const box = { x: x * k, y: y * k, w: w * k, h: h * k }
      // the picture as it is, with what the pattern's shape leaves out dimmed
      paintPicture(data, W, H, box)
      // the sample is all background there
      if (held.sample) return
      const context = getContext(stepPreview)
      context.fillStyle = 'rgba(0, 0, 0, 0.6)'
      context.fillRect(0, 0, W, box.y)
      context.fillRect(0, box.y + box.h, W, H - box.y - box.h)
      context.fillRect(0, box.y, box.x, box.h)
      context.fillRect(box.x + box.w, box.y, W - box.x - box.w, box.h)
    }
  }

  /** The picture shown is at most this many pixels on its long side (redrawn as a slider moves). */
  const MAX_SHOWN = 1536
  /** The camera live, or a movie playing: every frame is another picture. */
  const MAX_SHOWN_LIVE = 640

  const switchMode = (next: typeof mode) => {
    mode = next
    // the switch's thumb slides at the preview's pace (set first: rendering starts its slide)
    if (canMorph()) paceSwitch(MORPH_MS)
    renderImportPreview()
    morphPreview()
  }

  /** The Transform rows (zoom, pan, rotation), and the Preprocess rows in their order, each with a drag handle. */
  const buildStepList = () => {
    const held = app.held!
    const viewRows = VIEW_INFO.map(
      (k) =>
        `<li data-view="${k.key}" title="${k.hint}"><span class="handle fixed"></span><span class="name">${k.label}</span><span class="control"><input type="range" data-view-knob="${k.key}" min="${k.min}" max="${k.max}" step="${k.step}" /><span class="value"></span></span><span class="note"><button class="reset" data-reset="${k.key}" title="Reset"><i class="las la-undo"></i></button></span></li>`,
    )
    const stepRow = (id: ImageStepId) => {
      const info = IMAGE_STEP_INFO[id]
      return `<li data-step="${id}" title="${info.hint}"><span class="handle" title="Drag to reorder"><i class="las la-grip-lines"></i></span><label class="name"><input type="checkbox" data-toggle="${id}" /> ${info.label}</label><span class="control">${knobInput(info.knob)}</span><span class="note"></span></li>`
    }
    viewList.innerHTML = viewRows.join('')
    stepList.innerHTML = validOrder(held.settings.order).map(stepRow).join('')
    updateStepList()
  }

  /** The view rows from the held view: sliders, values, reset buttons. */
  const updateViewRows = () => {
    const held = app.held
    if (!held) return
    for (const k of VIEW_INFO) {
      const li = viewList.querySelector<HTMLElement>(`[data-view="${k.key}"]`)
      if (!li) continue
      const value = held.view[k.key]
      li.querySelector<HTMLInputElement>('input')!.value = `${value}`
      li.querySelector<HTMLElement>('.value')!.textContent =
        k.key === 'rotate' ? `${Math.round(value)}°` : k.key === 'zoom' ? `${value.toFixed(2)}×` : value.toFixed(2)
      li.querySelector<HTMLButtonElement>('.reset')!.disabled = value === NO_VIEW[k.key]
    }
    // the group's line, for when it's closed
    const { zoom, rotate } = held.view
    updateMirror()
    viewSummary.textContent = `${zoom.toFixed(2)}× · ${Math.round(rotate)}°`
  }

  // ---- the picture as in a mirror: a file, the camera, or a picture that already is a pattern ----

  /** A picture that already is a pattern, turned over. */
  let indexedMirror = false

  const updateMirror = () => {
    const side = (indexed ? indexedMirror : app.held?.view.mirror) ? 'mirror' : 'normal'
    mirrorModes.querySelector<HTMLElement>('.toggle')!.dataset.on = side
    for (const b of mirrorModes.querySelectorAll<HTMLElement>('[data-mirror]'))
      b.classList.toggle('selected', b.dataset.mirror === side)
  }

  const toggleMirror = () => {
    if (indexed && shown) {
      const { cells, width: w } = shown
      indexedMirror = !indexedMirror
      shown = { ...shown, cells: cells.map((_, i) => cells[i - (i % w) + w - 1 - (i % w)]) }
      app.cells = shown.cells
      updateMirror()
      repaintYarns()
    } else if (app.held) {
      app.held.view = mirrorView(app.held.view)
      updateViewRows()
      // the same picture: the same yarns
      scheduleRerun(false)
      app.mirrored(app.held.view.mirror)
    }
  }

  /** The view changed (a slider, a drag or a scroll on the preview): redraw on the next frame. */
  const changeView = (view: View) => {
    const held = app.held
    if (!held) return
    held.view = view
    updateViewRows()
    scheduleRerun(true)
  }

  /**
   * Drag either preview to pan the picture, scroll on it to zoom. `workPerPx`: picture pixels (of
   * the work image the view pans) per CSS pixel of that preview.
   */
  const setupPreviewPan = (preview: HTMLCanvasElement, workPerPx: (W: number, H: number) => number) => {
    preview.addEventListener('pointerdown', (e) => {
      const held = app.held
      if (!held || e.button !== 0 || indexed) return
      e.preventDefault()
      preview.setPointerCapture(e.pointerId)
      preview.classList.add('panning')
      let last = { x: e.clientX, y: e.clientY }
      const move = (ev: PointerEvent) => {
        const held = app.held
        if (!held) return
        const rect = sourceRect(held)
        const [W, H] = held.pixelated ? [app.width, app.height] : workSize(rect.w, rect.h)
        const k = workPerPx(W, H)
        const dx = (ev.clientX - last.x) * k
        const dy = (ev.clientY - last.y) * k
        last = { x: ev.clientX, y: ev.clientY }
        changeView(panBy(held.view, rect, W, H, dx, dy))
      }
      const end = () => {
        preview.classList.remove('panning')
        preview.removeEventListener('pointermove', move)
        preview.removeEventListener('pointerup', end)
        preview.removeEventListener('pointercancel', end)
      }
      preview.addEventListener('pointermove', move)
      preview.addEventListener('pointerup', end)
      preview.addEventListener('pointercancel', end)
    })
    preview.addEventListener(
      'wheel',
      (e) => {
        const held = app.held
        if (!held || indexed) return
        e.preventDefault()
        const { min, max } = VIEW_INFO[0]
        const zoom = clamp(Math.round(held.view.zoom * Math.exp(-e.deltaY * 0.002) * 100) / 100, min, max)
        changeView({ ...held.view, zoom })
      },
      { passive: false },
    )
  }

  // the dither and the sizes: as with the palettes, the one under the pointer is shown
  let ditherMenu: ReturnType<typeof mountHoverMenu> | null = null
  let sizeMenu: ReturnType<typeof mountHoverMenu> | null = null
  /** What was kept, while another is only looked at. */
  let keptDither: DitherMethod | null = null
  let keptSize: { width: number; height: number } | null = null

  const tryDither = (dither: DitherMethod) => {
    const held = app.held
    if (!held) return
    // not saved: only looked at
    held.settings = { ...held.settings, dither }
    updateStitchControls()
    rerunPipeline(false)
  }

  const mountStitchMenus = () => {
    // it's the stitches that change
    const opening = () => {
      if (mode === 'picture') switchMode('knit')
    }
    const dither = () => keptDither ?? app.held?.settings.dither ?? 'off'
    ditherMenu = mountHoverMenu(
      $('importDither'),
      'Mix two yarns stitch by stitch for the tones between them',
      {
        button: () => `<span class="label">${DITHER_INFO[dither()].label}</span>`,
        groups: () => [
          { items: DITHER_METHODS.map((m) => ({ id: m, html: DITHER_INFO[m].label, hint: DITHER_INFO[m].hint })) },
        ],
        kept: dither,
        opening,
        preview: (id) => {
          const kept = dither()
          keptDither = id === kept ? null : kept
          tryDither(id as DitherMethod)
        },
        keep: (id) => {
          keptDither = null
          if (app.held) changeSettings({ ...app.held.settings, dither: id as DitherMethod }, true, false)
        },
      },
      true,
    )
    const size = () => keptSize ?? { width: app.width, height: app.height }
    const idOf = (w: number, h: number) => `${w}x${h}`
    const sizeOf = (id: string) => id.split('x').map(Number) as [number, number]
    /** The size it is (none, if it isn't one of them). */
    const preset = () => idOf(size().width, size().height)
    sizeMenu = mountHoverMenu(
      $('importPresets'),
      'Sizes to pick from, in stitches',
      {
        // the size itself is in the fields by it
        button: () => '<span class="label">Presets</span>',
        groups: () =>
          SHAPES.map(({ title, sizes }) => ({
            title,
            items: sizes.map(([w, h]) => ({ id: idOf(w, h), html: `${w} × ${h}` })),
          })),
        kept: preset,
        opening,
        preview: (id) => {
          const kept = size()
          const back = id === preset()
          keptSize = back ? null : kept
          if (back) setImportSize(kept.width, kept.height)
          else setImportSize(...sizeOf(id))
        },
        keep: (id) => {
          keptSize = null
          setImportSize(...sizeOf(id))
        },
      },
      true,
    )
  }

  /** Stage 2 controls: size, colors, dithering, cleanup. */
  const buildStitchControls = () => {
    stitchControls.innerHTML = `
    <div class="field" title="Pattern size in stitches"><span class="name">Size</span><span class="size">
      <input type="number" data-size="width" min="${MIN_SIZE}" max="${MAX_WIDTH}" /> ×
      <input type="number" data-size="height" min="${MIN_SIZE}" max="${MAX_HEIGHT}" />
    </span><div id="importPresets"></div></div>
    <div class="field" title="Stitch height / width: depends on yarn and gauge. The picture is fitted to it, so it isn't stretched once knit"><span class="name">Ratio</span><span class="control">
      <input type="range" data-aspect min="${MIN_ASPECT}" max="${MAX_ASPECT}" step="0.01" />
      <input type="number" data-aspect min="${MIN_ASPECT}" max="${MAX_ASPECT}" step="0.01" />
    </span></div>
    <div class="field"><span class="name">Colors</span><span class="choices">${[2, 3, 4]
      .map((n) => `<button data-colors="${n}">${n}</button>`)
      .join('')}</span></div>
    <div class="field" title="Mix two yarns stitch by stitch for the tones between them"><span class="name">Dither</span><div id="importDither"></div></div>
    <div class="field" title="How much of the in-between tones the dithering makes: 0 is the nearest yarn"><span class="name">Strength</span><span class="control">${knobInput(DITHER_STRENGTH_KNOB)}</span></div>
    <div class="field" title="The darker side of edges in the darkest yarn, one stitch thick; the dithering goes around it. Higher: more edges"><span class="name">Outline</span><span class="control">${knobInput(OUTLINE_KNOB)}</span></div>
    <div class="field" title="Patches smaller than this many stitches take the color around them (off while dithering: it would erase the dither)"><span class="name">Cleanup</span><span class="control">${knobInput(CLEANUP_KNOB)}</span></div>`
    mountStitchMenus()
    updateStitchControls()
  }

  const updateKnob = (root: HTMLElement, k: Knob, settings: PipelineSettings, on = true) => {
    const input = root.querySelector<HTMLInputElement>(`[data-knob="${k.key}"]`)
    if (!input) return
    const value = settings[k.key] as number
    input.value = `${value}`
    input.disabled = !on
    ;(input.nextElementSibling as HTMLElement).textContent = formatKnob(value, k.step)
  }

  /** Stage 1 rows from the held settings: switches, knobs, values, notes. */
  const updateStepList = () => {
    const held = app.held
    if (!held) return
    updateViewRows()
    for (const li of stepList.querySelectorAll<HTMLElement>('li[data-step]')) {
      const id = li.dataset.step as ImageStepId
      const on = isOn(held.settings, id)
      li.querySelector<HTMLInputElement>('[data-toggle]')!.checked = on
      updateKnob(li, IMAGE_STEP_INFO[id].knob, held.settings, on)
      const detecting = id === 'background' && on && held.detectionNote
      li.querySelector<HTMLElement>('.note')!.textContent = detecting
        ? held.detectionNote === 'loading'
          ? 'loading (~15 MB, once)…'
          : held.detectionNote!
        : ''
      li.classList.toggle('off', !on)
    }
    // the group's line, for when it's closed: the steps that are on
    const on = validOrder(held.settings.order).filter((id) => isOn(held.settings, id))
    stepsSummary.textContent = on.length ? on.map((id) => IMAGE_STEP_INFO[id].label).join(' · ') : 'none'
  }

  const updateStitchControls = () => {
    const held = app.held
    if (!held) return
    for (const b of stitchControls.querySelectorAll<HTMLElement>('[data-colors]'))
      b.classList.toggle('selected', Number(b.dataset.colors) === app.colors)
    const dithering = held.settings.dither !== 'off'
    ditherMenu?.refresh()
    sizeMenu?.refresh()
    updateKnob(stitchControls, CLEANUP_KNOB, held.settings, !dithering)
    if (dithering)
      stitchControls.querySelector(`[data-knob="${CLEANUP_KNOB.key}"]`)!.nextElementSibling!.textContent = 'off'
    updateKnob(stitchControls, DITHER_STRENGTH_KNOB, held.settings, dithering)
    updateKnob(stitchControls, OUTLINE_KNOB, held.settings)
    if (!held.settings.outline)
      stitchControls.querySelector(`[data-knob="${OUTLINE_KNOB.key}"]`)!.nextElementSibling!.textContent = 'off'
    for (const input of stitchControls.querySelectorAll<HTMLInputElement>('[data-size]'))
      input.value = `${input.dataset.size === 'width' ? app.width : app.height}`
    for (const input of stitchControls.querySelectorAll<HTMLInputElement>('[data-aspect]'))
      input.value = `${app.aspect}`
  }

  /**
   * Stitch ratio changed in the dialog: the pattern is cut out of the picture at its knitted shape
   * (taller stitches, fewer rows for the same picture), so it isn't stretched once knit. The canvas
   * follows on Done.
   */
  const setImportAspect = (a: number) => {
    a = clamp(Math.round(a * 100) / 100 || app.aspect, MIN_ASPECT, MAX_ASPECT)
    if (a !== app.aspect) {
      app.aspect = a
      rerunPipeline(false)
    }
    updateStitchControls()
  }

  /** Size changed in the dialog: rerun at the new size; the canvas follows on Done. */
  const setImportSize = (w: number, h: number) => {
    w = clamp(Math.round(w) || app.width, MIN_SIZE, MAX_WIDTH)
    h = clamp(Math.round(h) || app.height, MIN_SIZE, MAX_HEIGHT)
    if (w !== app.width || h !== app.height) {
      app.width = w
      app.height = h
      rerunPipeline(false)
    }
    updateStitchControls()
  }

  const updateImportControls = () => {
    updateStepList()
    updateStitchControls()
  }

  /** Open the dialog; with `rerun`, run the pipeline first (a new palette) for its previews. */
  /** A picture that already is a pattern is shown as it would be knitted, with no knobs (see openIndexed). */
  const dialogBox = importModal.querySelector<HTMLElement>('.dialog.import')!
  let indexed = false
  let onProcess: ((mirror: boolean) => void) | null = null
  const setIndexed = (on: boolean) => {
    endMorph()
    indexed = on
    dialogBox.classList.toggle('indexed', on)
    $('indexedNote').hidden = !on
  }

  /** Put a picture that already is a pattern on the canvas as it is (no view; the app shows it). */
  const useIndexed = (ix: Indexed) => {
    shown = ix
    shownPalette = PICTURE
    app.width = ix.width
    app.height = ix.height
    app.colors = ix.colors.length
    app.cells = ix.cells
    // its colors as they are
    app.threads = pictureThreads(ix.colors, { id: PICTURE, name: '', colors: [] }, app.catalog)
  }

  /**
   * A picture that already is a pattern: it goes on the canvas as it is (its colors as yarns, the
   * most used one the background) and the view shows it knitted. Done keeps it; `process` hands it
   * to the importer instead (mirrored, if it was).
   */
  const openIndexed = (ix: Indexed, process: (mirror: boolean) => void) => {
    setEmpty(false)
    app.closeThreadPicker()
    useIndexed(ix)
    setIndexed(true)
    indexedMirror = false
    updateMirror()
    onProcess = process
    importModal.hidden = false
    app.opened()
    $('indexedSize').textContent = `${ix.width} × ${ix.height} stitches, ${ix.colors.length} colors`
    paletteMenu.refresh()
    showMode()
    paintKnitPreview()
    introduce()
  }

  /** Nothing to show yet (the sample loads). */
  const setEmpty = (empty: boolean) => importModal.querySelector('.dialog')!.classList.toggle('empty', empty)

  const openEmpty = () => {
    setIndexed(false)
    setEmpty(true)
    app.closeThreadPicker()
    importModal.hidden = false
    app.opened()
  }

  const openImportDialog = (rerun = false) => {
    setEmpty(false)
    setIndexed(false)
    app.closeThreadPicker()
    // shown first, so switching to the view doesn't open it again
    importModal.hidden = false
    app.opened()
    if (rerun) {
      const held = app.held!
      app.cells = pipelineCells(held, app, app.catalog, true).cells
      wearPalette()
    }
    buildStepList()
    buildStitchControls()
    paletteMenu.refresh()
    renderImportPreview()
  }

  const closeImportDialog = () => {
    endIntro()
    endMorph()
    paletteMenu.close()
    if (importModal.hidden) return
    importModal.hidden = true
    app.closed()
  }

  let rerunFrame = 0
  /** Whether the redraw waiting for the next frame makes a new palette. */
  let pendingRepalette = false

  /** A knob moved: redraw on the next frame (a dragged slider fires faster than that). */
  const scheduleRerun = (repalette: boolean) => {
    cancelAnimationFrame(rerunFrame)
    pendingRepalette ||= repalette
    rerunFrame = requestAnimationFrame(() => {
      const again = pendingRepalette
      pendingRepalette = false
      rerunPipeline(again)
    })
  }

  /**
   * A setting changed in the dialog: keep it for next time and redraw, with a new palette unless
   * `repalette` is false (the dithering only spreads the same yarns differently, so comparing
   * methods keeps the yarns).
   */
  const changeSettings = (settings: PipelineSettings, now = false, repalette = true) => {
    const held = app.held
    if (!held) return
    held.settings = settings
    saveSettings(held)
    updateImportControls()
    if (now) {
      cancelAnimationFrame(rerunFrame)
      rerunPipeline(repalette || pendingRepalette)
      pendingRepalette = false
    } else scheduleRerun(repalette)
    ensureDetection()
  }

  /**
   * Drag a step row by its handle to reorder the image steps; the view rows stay first. Listens on the
   * window: moving the row in the page would drop a pointer capture on its handle.
   */
  const setupStepDrag = () => {
    stepList.addEventListener('pointerdown', (e) => {
      const handle = (e.target as HTMLElement).closest<HTMLElement>('.handle:not(.fixed)')
      const li = handle?.closest<HTMLElement>('li')
      if (!handle || !li || e.button !== 0) return
      e.preventDefault()
      li.classList.add('dragging')
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return
        const rows = [...stepList.querySelectorAll<HTMLElement>('li[data-step]')].filter((r) => r !== li)
        // the first row whose middle is below the pointer: the dragged row goes before it
        const next = rows.find((r) => {
          const b = r.getBoundingClientRect()
          return ev.clientY < b.top + b.height / 2
        })
        if (next ? li.nextElementSibling !== next : stepList.lastElementChild !== li)
          next ? next.before(li) : stepList.append(li)
      }
      const end = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', end)
        window.removeEventListener('pointercancel', end)
        li.classList.remove('dragging')
        const order = [...stepList.querySelectorAll<HTMLElement>('li[data-step]')].map(
          (r) => r.dataset.step as ImageStepId,
        )
        if (app.held && order.join() !== app.held.settings.order.join())
          changeSettings({ ...app.held.settings, order }, true)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', end)
      window.addEventListener('pointercancel', end)
    })
  }

  // ---- listeners

  importModal.addEventListener('click', (e) => e.stopPropagation())
  $('indexedProcessBtn').addEventListener('click', () => onProcess?.(indexedMirror))
  // a switch: either side flips it
  mirrorModes.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.toggle')) toggleMirror()
  })
  // knobs, in both stages
  importModal.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement
    const key = input.dataset.knob as keyof PipelineSettings | undefined
    if (key && app.held)
      changeSettings({ ...app.held.settings, [key]: Number(input.value) }, false, !STITCH_ONLY.includes(key))
    const viewKey = input.dataset.viewKnob as keyof View | undefined
    if (viewKey && app.held) changeView({ ...app.held.view, [viewKey]: Number(input.value) })
    if (input.dataset.aspect !== undefined && input.type === 'range') setImportAspect(Number(input.value))
  })
  stepList.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement
    const id = input.dataset.toggle as ImageStepId | undefined
    if (!id || !app.held) return
    changeSettings(withStep(app.held.settings, id, input.checked), true)
  })
  imageControls.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    // a button in a group's line: not a click on the line, which opens or closes the group
    if (target.closest('summary button')) e.preventDefault()
    const reset = target.closest<HTMLElement>('[data-reset]')?.dataset.reset as keyof View | undefined
    if (reset && app.held) changeView({ ...app.held.view, [reset]: NO_VIEW[reset] })
  })
  previewModes.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('.toggle')) return
    // a switch: either side, or the side shown, flips it
    const side = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]')?.dataset.mode as typeof mode | undefined
    // pressed Knitted on the way there: there already
    if (introCut && side === 'knit') return
    switchMode(side && side !== mode ? side : mode === 'knit' ? 'picture' : 'knit')
  })
  // the fade is a show: a click, a touch or a key ends it
  importModal.addEventListener('pointerdown', () => {
    introCut = !originalPreview.hidden
    endIntro()
  })
  window.addEventListener('keydown', () => {
    if (!originalPreview.hidden) endIntro()
  })
  // the preview fills its area: again when the window changes
  new ResizeObserver(() => {
    endMorph()
    if (!importModal.hidden) repaintYarns()
  }).observe(importPreview.parentElement!)
  setupStepDrag()
  // the picture shows the whole work image; the knitted stitches, the box of it that becomes the pattern
  setupPreviewPan(stepPreview, (W) => W / stepPreview.clientWidth)
  setupPreviewPan(importPreview, (W, H) => {
    const box = app.held?.pixelated ? { w: W } : coverBox(W, H, app.width / (app.height * app.aspect))
    return box.w / importPreview.clientWidth
  })
  // size: on Enter, blur or the arrows (typing digit by digit would rerun at every partial number)
  stitchControls.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement
    if (input.dataset.aspect !== undefined && input.type === 'number') setImportAspect(Number(input.value))
    if (!input.dataset.size) return
    const value = Number(input.value)
    if (input.dataset.size === 'width') setImportSize(value, app.height)
    else setImportSize(app.width, value)
  })
  stitchControls.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    if (target.closest('summary button')) e.preventDefault()
    const count = target.closest<HTMLElement>('[data-colors]')
    if (count) app.setColors(Number(count.dataset.colors))
  })
  return {
    el: importModal,
    get isOpen() {
      return !importModal.hidden
    },
    open: openImportDialog,
    openEmpty,
    /** A new picture: shown as it is, then fading into the stitches. */
    introduce,
    openIndexed,
    useIndexed,
    /** Showing a picture that already is a pattern. */
    get indexed() {
      return indexed
    },
    close: closeImportDialog,
    /** Redraw from the held picture; a new palette (and yarns) if `repalette`. */
    rerun: rerunPipeline,
    /** The held picture changed (a camera's or a movie's frame): redraw; a new palette (and its yarns shown) if `repalette`. */
    pictureChanged(repalette: boolean) {
      rerunPipeline(repalette)
      if (repalette && !importModal.hidden) updateStitchControls()
    },
    setMirror(on: boolean) {
      if (app.held && app.held.view.mirror !== on) toggleMirror()
    },
    /** Find the person if Background needs it. */
    detect: ensureDetection,
    updateStitchControls,
  }
}
