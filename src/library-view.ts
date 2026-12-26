// Home, the library: the selected pattern knitted, large (scroll to zoom, drag to pan, double-click
// to fit), a strip of every pattern along the bottom (arrow keys move along it), and on the right
// its name (yours can be renamed), what it is, and what to do with it. Nothing is drawn here: the
// pattern selected is the canvas's, and Edit opens it to draw.
import { ask } from './ask.ts'
import { KnitRenderer } from './knit-render.ts'
import type { Library, LibraryItem } from './library.ts'
import { toRgba } from './pattern.ts'
import { nameField } from './name-field.ts'
import { escapeHtml as esc } from './util.ts'

export interface LibraryViewHost {
  library: Library
  /** The pattern on the canvas (null: a new one not kept yet). */
  current(): string | null
  /** A pattern selected: it becomes the canvas's (shown, not changed). */
  show(id: string): void
  /** Open a pattern on the canvas and go draw. */
  edit(id: string): void
  /** The yarns you have. */
  catalog(): string[]
  addYarns(yarns: string[]): void
  /** Your pattern `id` was deleted. */
  deleted(id: string): void
  closed(): void
}

const ZOOM_MIN = 0.75
const ZOOM_MAX = 8
const MARGIN = 24

/** The pattern one pixel per stitch. */
const imageOf = (item: LibraryItem) => {
  const { width, height, cells, threads } = item.state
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
    const { width, height, aspect } = it.state
    const fit = Math.min((W - 2 * MARGIN) / width, (H - 2 * MARGIN) / (height * aspect))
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
    if (!it) {
      factsEl.innerHTML = ''
      return
    }
    const { width, height, aspect, colors, threads } = it.state
    const yarns = threads.slice(0, colors)
    const missing = yarns.filter((t) => !host.catalog().includes(t))
    factsEl.innerHTML = `
      <dl>
        <dt>Size</dt><dd>${width} × ${height} stitches</dd>
        <dt>Stitch ratio</dt><dd>${aspect}</dd>
        <dt>Yarns</dt><dd class="yarns">${yarns
          .map(
            (t) =>
              `<span><i class="dot" style="background:${t}"></i>${t}${
                missing.includes(t)
                  ? `<button data-add="${t}" title="Add it to your catalog">Add</button>`
                  : '<small title="In your catalog"><i class="las la-check"></i> in catalog</small>'
              }</span>`,
          )
          .join('')}${
          missing.length > 1
            ? `<button data-add="${missing.join()}" title="Add the ${missing.length} yarns that aren't in your catalog">Add all to catalog</button>`
            : ''
        }</dd>
        <dt>Made</dt><dd>${when(it.created)}</dd>
        ${it.updated !== it.created ? `<dt>Changed</dt><dd>${when(it.updated)}</dd>` : ''}
      </dl>`
  }

  // ---- the strip: a thumbnail per pattern, newest first ----

  /** Thumbnails drawn, by id and last change. */
  const thumbs = new Map<string, { updated: number; canvas: HTMLCanvasElement }>()

  const thumbOf = (it: LibraryItem) => {
    const known = thumbs.get(it.id)
    if (known && known.updated === it.updated) return known.canvas
    const c = document.createElement('canvas')
    c.width = it.state.width
    c.height = it.state.height
    c.getContext('2d')!.putImageData(imageOf(it), 0, 0)
    // shown with its stitch ratio, fitted in the tile
    c.style.aspectRatio = `${it.state.width} / ${it.state.height * it.state.aspect}`
    thumbs.set(it.id, { updated: it.updated, canvas: c })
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
    selected = id
    if (id) host.show(id)
    const it = item()
    image = it ? imageOf(it) : null
    showInfo()
    showSelected()
    if (changed) fit()
    else draw()
    editBtn.disabled = duplicateBtn.disabled = deleteBtn.disabled = !it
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
      image = imageOf(item()!)
      showInfo()
      draw()
    }
  })

  // ---- actions ----

  factsEl.addEventListener('click', (e) => {
    const yarns = (e.target as HTMLElement).closest<HTMLElement>('[data-add]')?.dataset.add
    if (!yarns) return
    host.addYarns(yarns.split(','))
    showInfo()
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
    if (by !== undefined) {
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
  stage.addEventListener('pointerdown', (e) => {
    if (zoom <= 1 || e.button !== 0) return
    const start = { x: e.clientX - pan.x, y: e.clientY - pan.y }
    stage.setPointerCapture(e.pointerId)
    stage.classList.add('panning')
    const move = (m: PointerEvent) => {
      pan = { x: m.clientX - start.x, y: m.clientY - start.y }
      draw()
    }
    stage.addEventListener('pointermove', move)
    stage.addEventListener(
      'pointerup',
      () => {
        stage.removeEventListener('pointermove', move)
        stage.classList.remove('panning')
      },
      { once: true },
    )
  })
  stage.addEventListener('dblclick', fit)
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
