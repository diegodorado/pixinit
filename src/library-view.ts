// Home, the library: the selected pattern knitted, large (scroll to zoom, drag to pan, tap
// to fit), a strip of every pattern along the bottom (arrow keys move along it), and on the right
// its name (yours can be renamed), what it is, its yarns, and what to do with it. Nothing is drawn
// here: the pattern selected is the canvas's, and Edit opens it to draw. The whole
// library can be looked at in a palette (in the bar): the patterns keep their own yarns.
import { ask } from './ask.ts'
import { createFullscreen } from './fullscreen.ts'
import { KnitRenderer } from './knit-render.ts'
import type { Library, LibraryItem } from './library.ts'
import { mountPaletteMenu } from './palette-menu.ts'
import { colorName, findPalette, patternPalettes, PICTURE, pictureThreads } from './palettes.ts'
import { toRgba } from './pattern.ts'
import { nameField } from './name-field.ts'
import { escapeHtml as esc } from './util.ts'

export interface LibraryViewHost {
  library: Library
  /** The pattern on the canvas (null: a new one not kept yet). */
  current(): string | null
  /** A pattern selected: it becomes the canvas's (shown, not changed). */
  show(id: string): void
  /** Its stitch ratio, as it's being changed. */
  aspect(): number
  /** Open a pattern on the canvas and go draw. */
  edit(id: string): void
  /** The yarns you have. */
  catalog(): string[]
  /** The palette patterns are seen in, here (its id). */
  palette(): string
  setPalette(id: string): void
  addYarns(yarns: string[]): void
  /** Your pattern `id` was deleted. */
  deleted(id: string): void
  showError(message: string): void
  closed(): void
}

/** Full screen, each pattern is shown this long, */
const SLIDE_MS = 6000
/** and fades into the next one: by itself, or sooner with the arrows. */
const FADE_MS = 1200
const FADE_KEY_MS = 400
const ZOOM_MIN = 0.75
const ZOOM_MAX = 8
/** How far a press may move and still be a tap, in CSS pixels. */
const TAP_SLOP = 4
const MARGIN = 24

/** The pattern one pixel per stitch. */
const imageOf = (item: LibraryItem, threads: string[]) => {
  const { width, height, cells } = item.state
  const image = new ImageData(width, height)
  toRgba(cells, threads, image.data)
  return image
}

export function createLibraryView(host: LibraryViewHost) {
  const { library } = host
  const modal = document.getElementById('libraryModal')!
  const stage = modal.querySelector<HTMLElement>('.libStage')!
  const preview = modal.querySelector<HTMLCanvasElement>('#libPreview')!
  const zoomEl = modal.querySelector<HTMLElement>('#libZoom')!
  const strip = modal.querySelector<HTMLElement>('#libStrip')!
  const nameEl = modal.querySelector<HTMLInputElement>('#libName')!
  const factsEl = modal.querySelector<HTMLElement>('#libFacts')!
  const editBtn = modal.querySelector<HTMLButtonElement>('#libEditBtn')!
  const duplicateBtn = modal.querySelector<HTMLButtonElement>('#libDuplicateBtn')!
  const deleteBtn = modal.querySelector<HTMLButtonElement>('#libDeleteBtn')!
  const yarnsEl = modal.querySelector<HTMLElement>('#libYarns')!
  const empty = modal.querySelector<HTMLElement>('#libEmpty')!
  let knit: KnitRenderer | null = null

  let selected: string | null = null
  let zoom = 1
  let pan = { x: 0, y: 0 }
  /** The selected pattern's stitches, made once per selection. */
  let image: ImageData | null = null

  const item = () => library.get(selected)

  // renamed in place
  const name = nameField(nameEl, {
    get: () => item()?.name ?? '',
    set: (n) => selected && library.rename(selected, n),
    editable: () => !!item(),
  })

  const draw = () => {
    const it = item()
    if (!it || !image || modal.hidden) return
    knit ??= new KnitRenderer(preview)
    const W = stage.clientWidth
    const H = stage.clientHeight
    if (!W || !H) return
    const { width, height } = it.state
    const aspect = host.aspect()
    const margin = full.isOn ? 0 : MARGIN
    const fit = Math.min((W - 2 * margin) / width, (H - 2 * margin) / (height * aspect))
    const w = width * fit * zoom
    const h = height * aspect * fit * zoom
    knit.draw(image, W, H, { x: (W - w) / 2 + pan.x, y: (H - h) / 2 + pan.y, w, h })
    zoomEl.textContent = `${Math.round(zoom * 100)}%`
  }

  const fit = () => {
    zoom = 1
    pan = { x: 0, y: 0 }
    draw()
  }

  const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

  /** The side: name, what it is (size, stitch ratio, yarns, when), what can be done with it. */
  const showInfo = () => {
    const it = item()
    name.refresh()
    nameEl.title = 'Rename it'
    empty.hidden = !!it
    paletteEl.hidden = !it
    if (!it) {
      factsEl.innerHTML = yarnsEl.innerHTML = ''
      return
    }
    const { width, height } = it.state
    const aspect = host.aspect()
    factsEl.innerHTML = `
      <dl>
        <dt>Size</dt><dd>${width} × ${height} stitches</dd>
        <dt>Stitch ratio</dt><dd>${aspect}</dd>
        <dt>Made</dt><dd>${when(it.created)}</dd>
        ${it.updated !== it.created ? `<dt>Changed</dt><dd>${when(it.updated)}</dd>` : ''}
      </dl>`
    showYarns(it)
  }

  // ---- its yarns ----

  const paletteEl = modal.querySelector<HTMLElement>('#homePalette')!

  /** A palette only looked at (its id), not kept. */
  let trying: string | null = null

  const palettesOf = (it: LibraryItem) => patternPalettes(it.state.threads.slice(0, it.state.colors), host.catalog())

  /** The yarns a pattern is shown in: its own, or the palette's version for its number of colors. */
  const threadsOf = (it: LibraryItem) => {
    const { threads, colors } = it.state
    const palette = findPalette(palettesOf(it), trying ?? host.palette())
    return palette.id === PICTURE ? threads : pictureThreads(threads.slice(0, colors), palette, host.catalog())
  }

  const paletteMenu = mountPaletteMenu(paletteEl, 'View in a palette', {
    groups: () => {
      const it = item()
      return it ? palettesOf(it) : []
    },
    kept: () => host.palette(),
    // only how they're shown: Edit is where a pattern changes
    note: 'View only',
    preview: (p) => {
      // back on the one kept: nothing is tried
      const it = item()
      trying = it && p.id === findPalette(palettesOf(it), host.palette()).id ? null : p.id
      showAll()
    },
    keep: (p) => {
      host.setPalette(p.id)
      trying = null
      showAll()
    },
  })

  /** The pattern selected, its yarns and every thumbnail again, in the palette. */
  const showAll = () => {
    const it = item()
    image = it ? imageOf(it, threadsOf(it)) : null
    showInfo()
    draw()
    library.items.forEach(thumbOf)
  }

  /**
   * Its yarns: each by name or, in a palette, beside the one it's shown in; the one shown is in the
   * catalog, or can be added. Then the ones missing, all at once.
   */
  const showYarns = (it: LibraryItem) => {
    const own = it.state.threads.slice(0, it.state.colors)
    const yarns = threadsOf(it).slice(0, it.state.colors)
    const inPalette = findPalette(palettesOf(it), trying ?? host.palette()).id !== PICTURE
    const catalog = host.catalog()
    const missing = yarns.filter((t) => !catalog.includes(t))
    const have = yarns.length - missing.length
    const dot = (t: string, title: string) =>
      `<i class="dot" style="background:${t}" title="${title} ${colorName(t)}"></i>`
    const word = (t: string) => colorName(t)[0].toUpperCase() + colorName(t).slice(1)
    yarnsEl.innerHTML = `<h3>Yarns <span>${
      missing.length ? `${have} of ${yarns.length} in your catalog` : 'all in your catalog'
    }</span></h3>
      <ul>${yarns
        .map(
          (t, slot) =>
            `<li>${
              inPalette
                ? `${dot(own[slot], 'The pattern’s own:')}<code class="own">${own[slot]}</code><i class="las la-arrow-right"></i>${dot(t, 'Shown in:')}<code>${t}</code>`
                : `${dot(t, '')}<span class="name">${word(t)}</span><code>${t}</code>`
            }${
              missing.includes(t)
                ? `<button data-add="${t}" title="Add ${t} to your catalog" aria-label="Add ${t} to your catalog"><i class="las la-plus"></i></button>`
                : '<i class="las la-check have" title="In your catalog"></i>'
            }</li>`,
        )
        .join('')}</ul>
      ${missing.length > 1 ? `<button class="all" data-add="${missing.join()}">Add ${missing.length === yarns.length ? 'all' : 'the other'} ${missing.length} to your catalog</button>` : ''}`
  }

  // ---- the strip: a thumbnail per pattern, newest first ----

  /** Thumbnails drawn, by id, and what each was drawn from. */
  const thumbs = new Map<string, { from: string; canvas: HTMLCanvasElement }>()

  const thumbOf = (it: LibraryItem) => {
    const known = thumbs.get(it.id)
    const threads = threadsOf(it)
    const from = `${it.updated} ${threads.join()}`
    if (known?.from === from) return known.canvas
    // the same canvas, drawn again: it may be in the strip
    const c = known?.canvas ?? document.createElement('canvas')
    c.width = it.state.width
    c.height = it.state.height
    c.getContext('2d')!.putImageData(imageOf(it, threads), 0, 0)
    // shown with its stitch ratio, fitted in the tile
    c.style.aspectRatio = `${it.state.width} / ${it.state.height * it.state.aspect}`
    thumbs.set(it.id, { from, canvas: c })
    return c
  }

  const renderStrip = () => {
    const items = library.items
    strip.innerHTML = items
      .map(
        (it) =>
          `<button class="thumb${it.id === selected ? ' on' : ''}" data-id="${esc(it.id)}" title="${esc(it.name)}"><span class="pic"></span><span class="name">${esc(it.name)}</span></button>`,
      )
      .join('')
    strip.querySelectorAll<HTMLElement>('.thumb').forEach((b, i) => b.querySelector('.pic')!.append(thumbOf(items[i])))
  }

  const showSelected = () => {
    strip.querySelectorAll<HTMLElement>('.thumb').forEach((b) => b.classList.toggle('on', b.dataset.id === selected))
    strip.querySelector('.thumb.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  const select = (id: string | null) => {
    const changed = id !== selected
    // a palette only looked at was the other one's
    if (changed) paletteMenu.close()
    selected = id
    if (id) host.show(id)
    const it = item()
    image = it ? imageOf(it, threadsOf(it)) : null
    paletteMenu.refresh()
    showInfo()
    showSelected()
    if (changed) fit()
    else draw()
    editBtn.disabled = duplicateBtn.disabled = deleteBtn.disabled = fullBtn.disabled = !it
  }

  // ---- full screen: a slideshow of the library, around and around; the arrows still move ----

  const fullBtn = modal.querySelector<HTMLButtonElement>('#libFullBtn')!
  const leaving = modal.querySelector<HTMLCanvasElement>('#libLeaving')!
  let slideTimer: ReturnType<typeof setTimeout> | undefined
  /** Space holds the one shown. */
  let held = false
  /** The next one, in a while: counted again from any move. */
  const waitSlide = () => {
    clearTimeout(slideTimer)
    if (full.isOn && !held) slideTimer = setTimeout(() => slide(1, FADE_MS), SLIDE_MS)
  }
  const full = createFullscreen(modal.querySelector<HTMLElement>('.dialog')!, 'libFullBtn', host.showError, () => {
    held = false
    leaving.hidden = true
    fit()
    waitSlide()
  })

  /** To the next pattern (or back), the one shown fading into it; after the last, the first. */
  const slide = (by: number, ms: number) => {
    const items = library.items
    waitSlide()
    if (items.length < 2) return
    // what's on screen stays over the new one, and goes
    leaving.width = preview.width
    leaving.height = preview.height
    leaving.getContext('2d')!.drawImage(preview, 0, 0)
    leaving.hidden = false
    const at = items.findIndex((i) => i.id === selected)
    select(items[(at + by + items.length) % items.length].id)
    for (const a of [...leaving.getAnimations(), ...preview.getAnimations()]) a.cancel()
    preview.animate({ opacity: [0, 1] }, { duration: ms, easing: 'ease-out' })
    leaving.animate({ opacity: [1, 0] }, { duration: ms, easing: 'ease-in-out' }).onfinish = () => {
      leaving.hidden = true
    }
  }

  /** Move along the strip. */
  const step = (by: number) => {
    const items = library.items
    if (!items.length) return
    const at = items.findIndex((i) => i.id === selected)
    select(items[Math.min(items.length - 1, Math.max(0, at + by))].id)
  }

  // the library changed (here, or by drawing): the strip follows, the selection stays if it can
  library.listen(() => {
    if (modal.hidden) return
    renderStrip()
    if (!item()) select(library.get(host.current()) ? host.current() : (library.items[0]?.id ?? null))
    else {
      paletteMenu.refresh()
      showAll()
    }
  })

  // ---- actions ----

  yarnsEl.addEventListener('click', (e) => {
    const yarns = (e.target as HTMLElement).closest<HTMLElement>('[data-add]')?.dataset.add
    if (!yarns) return
    host.addYarns(yarns.split(','))
    // what's shown in the catalog's yarns may change with it
    paletteMenu.refresh()
    showAll()
  })

  strip.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.thumb')
    if (b) select(b.dataset.id!)
  })
  strip.addEventListener('dblclick', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.thumb')
    if (b) host.edit(b.dataset.id!)
  })

  editBtn.addEventListener('click', () => selected && host.edit(selected))
  duplicateBtn.addEventListener('click', () => {
    if (!selected) return
    const copy = library.duplicate(selected)
    if (copy) select(copy.id)
  })
  const remove = async () => {
    const it = item()
    if (!it) return
    if (!(await ask({ title: `Delete “${it.name}”?`, text: 'It leaves the library for good.', ok: 'Delete' }))) return
    // the next one along the strip gets selected
    const items = library.items
    const at = items.findIndex((i) => i.id === it.id)
    const next = items[at + 1] ?? items[at - 1]
    library.remove(it.id)
    host.deleted(it.id)
    select(next?.id ?? null)
  }
  deleteBtn.addEventListener('click', remove)

  document.addEventListener('keydown', (e) => {
    if (modal.hidden || e.defaultPrevented || document.querySelector('.modal.ask:not([hidden])')) return
    if ((e.target as HTMLElement).matches('input, textarea, select')) return
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]
    if (e.code === 'KeyF' && !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) && item()) {
      e.preventDefault()
      full.toggle()
    } else if (full.isOn) {
      // only what's looked at: nothing is edited or deleted from here
      if (by !== undefined) slide(by, FADE_KEY_MS)
      else if (e.code === 'Space') {
        if (!e.repeat) held = !held
        waitSlide()
      } else return
      e.preventDefault()
    } else if (by !== undefined) {
      e.preventDefault()
      step(by)
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      const items = library.items
      select((e.key === 'Home' ? items[0] : items[items.length - 1])?.id ?? null)
    } else if (e.key === 'Enter' && selected) {
      e.preventDefault()
      host.edit(selected)
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && item()) {
      e.preventDefault()
      remove()
    }
  })

  // zoom and pan, as on the canvas
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      waitSlide()
      const before = zoom
      zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom * Math.exp(-e.deltaY / 400)))
      if (zoom <= 1) pan = { x: 0, y: 0 }
      else {
        // keep the point under the pointer still
        const r = stage.getBoundingClientRect()
        const px = e.clientX - r.left - r.width / 2
        const py = e.clientY - r.top - r.height / 2
        pan = { x: px - ((px - pan.x) * zoom) / before, y: py - ((py - pan.y) * zoom) / before }
      }
      draw()
    },
    { passive: false },
  )
  // a drag pans (zoomed in), a tap fits it again
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return
    waitSlide()
    const from = { ...pan }
    let dragged = false
    stage.setPointerCapture(e.pointerId)
    const move = (m: PointerEvent) => {
      const dx = m.clientX - e.clientX
      const dy = m.clientY - e.clientY
      dragged ||= Math.hypot(dx, dy) > TAP_SLOP
      if (!dragged || zoom <= 1) return
      stage.classList.add('panning')
      pan = { x: from.x + dx, y: from.y + dy }
      draw()
    }
    const end = (u: PointerEvent) => {
      stage.removeEventListener('pointermove', move)
      stage.removeEventListener('pointerup', end)
      stage.removeEventListener('pointercancel', end)
      stage.classList.remove('panning')
      if (u.type === 'pointerup' && !dragged) fit()
    }
    stage.addEventListener('pointermove', move)
    stage.addEventListener('pointerup', end)
    stage.addEventListener('pointercancel', end)
  })
  new ResizeObserver(draw).observe(stage)

  /** Open on pattern `id` (by default the one on the canvas, else the first). */
  const open = (id: string | null = host.current()) => {
    modal.hidden = false
    renderStrip()
    selected = null
    select(library.get(id) ? id : (library.items[0]?.id ?? null))
  }

  const close = () => {
    if (modal.hidden) return
    paletteMenu.close()
    full.leave()
    clearTimeout(slideTimer)
    modal.hidden = true
    host.closed()
  }

  return {
    open,
    close,
    /** The stitch ratio of the one selected changed. */
    ratioChanged: () => {
      if (modal.hidden) return
      showInfo()
      draw()
    },
    get isOpen() {
      return !modal.hidden
    },
  }
}
