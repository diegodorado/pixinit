// The yarns view: the catalog of yarns the picker offers, with the pattern's own yarns first, and
// the selected yarn's color on the right. Opened from the yarn picker's "Manage yarns…".
//
// Changing a yarn's color changes it in the catalog and, if the pattern knits with it, on the
// pattern too (one undo step for each yarn picked and changed). Deleting a yarn takes it out of
// the catalog only: the pattern keeps knitting with it.
//
// As on the rail, the pattern's yarns can be reordered (the stitches go with their yarn: the
// picture stays, the machine's order changes) and replaced by another yarn (the stitches stay and
// take its color; a yarn the pattern already knits with swaps places). From the panel (Position,
// Use as color) or by dragging: a pattern yarn onto another position, a catalog yarn onto a color.
import { ask } from './ask.ts'
import { type Hsv, hexToRgb, hexToHsv, hsvToHex } from './color.ts'
import { KnitRenderer } from './knit-render.ts'
import { arrowTo, reveal } from './menu-keys.ts'
import { DEFAULT_ASPECT, DEFAULT_CATALOG, normalizeColor, sortByHue } from './pattern.ts'
import { $, clamp } from './util.ts'

/** How long a pattern yarn takes to slide to its new place while another is dragged. */
const SLIDE_MS = 160

/** Stitches across the knitted swatch of the selected yarn. */
const SWATCH_STITCHES = 28

/** What the view reads and changes of the app. */
export interface YarnsHost {
  /** The user's yarns (setting it keeps them). */
  catalog: string[]
  readonly threads: string[]
  /** How many of the threads the pattern knits with. */
  readonly colors: number
  /** Knit with this many of the threads. */
  setColors(n: number): void
  /** Knit slot `slot` with `color`; `newStep` starts an undo step (the first change of a yarn). */
  recolorThread(slot: number, color: string, newStep: boolean): void
  /** Move the yarn of slot `from` to slot `to`, its stitches with it (one undo step). */
  moveSlot(from: number, to: number): void
  /** Knit slot `slot` with `color`; the slot already knitting it, if any, takes the old one (one undo step). */
  useThread(slot: number, color: string): void
  closed(): void
}

export function createYarnsPage(app: YarnsHost) {
  const modal = $('yarnsModal')
  const count = $('yarnsCount')
  const used = $('yarnsUsed')
  const colorChoices = $('yarnsColors')
  const list = $('yarnsList')
  const empty = $('yarnEmpty')
  const form = $('yarnForm')
  const swatch = $<HTMLCanvasElement>('yarnSwatch')
  const swatchKnit = new KnitRenderer(swatch)
  const hexInput = $<HTMLInputElement>('yarnHex')
  const svArea = $('yarnSv')
  const svMarker = svArea.querySelector<HTMLElement>('.svMarker')!
  const hueBar = $('yarnHue')
  const hueMarker = hueBar.querySelector<HTMLElement>('.hueMarker')!
  const note = $('yarnNote')
  const slotsEl = $('yarnSlots')
  const deleteBtn = $<HTMLButtonElement>('yarnDeleteBtn')
  const addBtn = $<HTMLButtonElement>('yarnAddBtn')

  /** The yarn shown on the right, by its color. */
  let selected: string | null = null
  let hsv: Hsv = { h: 0, s: 0, v: 0 }
  /** The selected yarn was changed already: later changes join its undo step. */
  let changed = false
  /** A color picked that another yarn has: the selected one keeps its color, and the note says why. */
  let clash: string | null = null

  /** The pattern's slots (0-based) that knit with `color`. */
  const slotsOf = (color: string) => app.threads.slice(0, app.colors).flatMap((t, i) => (t === color ? [i] : []))

  /** A yarn's tile; on the pattern it has its slot, and both kinds can be dragged onto a slot. */
  const tile = (color: string, label: string, mark = '', slot: number | null = null) =>
    `<button class="yarnTile${color === selected ? ' selected' : ''}" data-yarn="${color}"${slot === null ? '' : ` data-slot="${slot}"`} title="${color}" draggable="true">
      <span class="sw" style="background:${color}"></span>
      <span class="label"><span>${label}</span><span class="mark">${mark}</span></span>
    </button>`

  const render = () => {
    const n = app.catalog.length
    count.textContent = `${n} ${n === 1 ? 'yarn' : 'yarns'} in your catalog`
    colorChoices.innerHTML = [2, 3, 4]
      .map((k) => `<button data-colors="${k}" class="${k === app.colors ? 'selected' : ''}">${k}</button>`)
      .join('')
      .concat('<span class="unit">yarns</span>')
    used.innerHTML = app.threads
      .slice(0, app.colors)
      .map((t, i) => tile(t, `${i + 1} · ${t}`, app.catalog.includes(t) ? '' : 'not in catalog', i))
      .join('')
    list.innerHTML = sortByHue(app.catalog)
      .map((c) => tile(c, c, slotsOf(c).length ? '●' : ''))
      .join('')
    renderForm()
  }

  const renderForm = () => {
    empty.hidden = selected !== null
    form.hidden = selected === null
    if (selected === null) return
    const { h, s, v } = hsv
    drawSwatch(selected)
    svArea.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), hsl(${h}, 100%, 50%)`
    svMarker.style.left = `${s * 100}%`
    svMarker.style.top = `${(1 - v) * 100}%`
    hueMarker.style.left = `${(h / 360) * 100}%`
    if (document.activeElement !== hexInput) hexInput.value = selected
    const inCatalog = app.catalog.includes(selected)
    const slots = slotsOf(selected)
    renderSlots(slots[0] ?? null)
    note.textContent = [
      inCatalog ? '' : 'Not in your catalog: the picker doesn’t offer it.',
      clash ? `${clash} is another yarn of your catalog.` : '',
    ]
      .filter(Boolean)
      .join(' ')
    deleteBtn.hidden = !inCatalog
    deleteBtn.disabled = app.catalog.length <= 1
    addBtn.hidden = inCatalog
  }

  /** Position (a pattern yarn) and Use as color: each color button shows the yarn it knits now. */
  const renderSlots = (slot: number | null) => {
    const n = app.colors
    const position =
      slot === null
        ? ''
        : `<div class="row"><span class="what">Position</span>${Array.from(
            { length: n },
            (_, i) =>
              `<button class="pos${i === slot ? ' current' : ''}" data-move-to="${i}" ${i === slot ? 'disabled' : ''} title="${
                i === slot ? `Color ${i + 1}` : `Move to ${i + 1} (the stitches go with it, the others make room)`
              }">${i + 1}</button>`,
          ).join('')}</div>`
    const use = app.threads
      .slice(0, n)
      .map(
        (t, i) =>
          `<button class="use${i === slot ? ' current' : ''}" data-use="${i}" ${i === slot ? 'disabled' : ''} title="${
            i === slot
              ? `Color ${i + 1} is this yarn`
              : slot === null
                ? `Knit color ${i + 1} with this yarn instead of ${t}`
                : `Swap with color ${i + 1} (${t})`
          }"><span class="sw" style="background:${t}"></span>${i + 1}</button>`,
      )
      .join('')
    slotsEl.innerHTML = `${position}<div class="row"><span class="what">${slot === null ? 'Use as color' : 'Swap with'}</span>${use}</div>`
  }

  /** The yarn knitted: a few rows of stitches at the default stitch ratio, as on the canvas. */
  const drawSwatch = (color: string) => {
    const w = swatch.clientWidth
    const h = swatch.clientHeight
    if (!w || !h) return
    const cols = SWATCH_STITCHES
    const rows = Math.max(1, Math.round((cols * h) / (w * DEFAULT_ASPECT)))
    const [r, g, b] = hexToRgb(color)
    const stitches = new ImageData(cols, rows)
    for (let i = 0; i < cols * rows; i++) stitches.data.set([r, g, b, 255], i * 4)
    swatchKnit.draw(stitches, w, h)
  }

  const select = (color: string | null) => {
    selected = color
    changed = false
    clash = null
    if (color) hsv = hexToHsv(color)
    render()
  }

  /** The selected yarn becomes `next`, in the catalog and on the pattern. */
  const recolor = (next: string) => {
    const old = selected
    if (old === null || next === old) return
    // two yarns of one color would be one: keep the old one until the color is free
    clash = app.catalog.includes(next) ? next : null
    if (clash) {
      renderForm()
      return
    }
    if (app.catalog.includes(old)) app.catalog = app.catalog.map((c) => (c === old ? next : c))
    for (const slot of slotsOf(old)) {
      app.recolorThread(slot, next, !changed)
      changed = true
    }
    selected = next
    render()
  }

  const fromHsv = () => recolor(hsvToHex(hsv))

  /** A new yarn, a color the catalog doesn't have yet, selected to be changed. */
  const newYarn = () => {
    let color = '#808080'
    for (let i = 0; app.catalog.includes(color) && i < 50; i++)
      color = hsvToHex({ h: Math.random() * 360, s: 0.5 + Math.random() * 0.4, v: 0.6 + Math.random() * 0.35 })
    if (app.catalog.includes(color)) return
    app.catalog = [...app.catalog, color]
    select(color)
  }

  const deleteYarn = () => {
    if (selected === null || app.catalog.length <= 1) return
    app.catalog = app.catalog.filter((c) => c !== selected)
    select(null)
  }

  const resetYarns = async () => {
    const ok = await ask({
      title: 'Reset your yarns?',
      text: 'Your catalog goes back to the default yarns. The pattern keeps knitting with its own.',
      ok: 'Reset',
    })
    if (!ok) return
    app.catalog = [...DEFAULT_CATALOG]
    select(null)
  }

  /** Track a pointer dragged over `el`, reporting its position as fractions of the element. */
  const dragArea = (el: HTMLElement, onMove: (x: number, y: number) => void) => {
    const report = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      onMove(clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1))
    }
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      el.setPointerCapture(e.pointerId)
      report(e)
      el.addEventListener('pointermove', report)
      el.addEventListener('pointerup', () => el.removeEventListener('pointermove', report), { once: true })
    })
  }

  // ---- listeners

  colorChoices.addEventListener('click', (e) => {
    const n = (e.target as HTMLElement).closest<HTMLElement>('[data-colors]')?.dataset.colors
    if (n) app.setColors(Number(n))
  })
  slotsEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button')
    if (!b || b.disabled || selected === null) return
    const slot = slotsOf(selected)[0]
    if (b.dataset.moveTo) app.moveSlot(slot, Number(b.dataset.moveTo))
    else if (b.dataset.use) app.useThread(Number(b.dataset.use), selected)
    render()
  })

  // ---- dragging: a pattern yarn to another position (the others make room), or a catalog yarn
  // onto a color (every color shows it can take it)

  /** What is being dragged: a pattern slot (to move), or a catalog yarn (to use). */
  let dragging: { slot: number } | { yarn: string } | null = null
  /** While a pattern yarn is dragged: the slots in the order shown, the dragged one where it would go. */
  let order: number[] = []
  const tileOf = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('.yarnTile')
  const usedTiles = () => [...used.querySelectorAll<HTMLElement>('.yarnTile')]
  const allTiles = () => [...usedTiles(), ...list.querySelectorAll<HTMLElement>('.yarnTile')]
  /** The tile selected, among all of them: where the arrows go from. */
  let cursor = -1
  /** The tiles in `order`, each numbered by where it would be, sliding there from where it was. */
  const showOrder = () => {
    const tiles = usedTiles()
    const before = tiles.map((t) => t.getBoundingClientRect())
    for (const t of tiles) {
      const at = order.indexOf(Number(t.dataset.slot))
      t.style.order = `${at}`
      t.querySelector('.label > span')!.textContent = `${at + 1} · ${t.dataset.yarn}`
    }
    tiles.forEach((t, i) => {
      const after = t.getBoundingClientRect()
      const dx = before[i].left - after.left
      const dy = before[i].top - after.top
      if (dx || dy)
        t.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], {
          duration: SLIDE_MS,
          easing: 'ease-out',
        })
    })
  }
  /** Select the dragged yarn without redrawing the tiles (that would end the drag). */
  const selectDragged = (color: string) => {
    selected = color
    changed = false
    clash = null
    hsv = hexToHsv(color)
    for (const t of allTiles()) t.classList.toggle('selected', t.dataset.yarn === color)
    renderForm()
  }

  const endDrag = () => {
    dragging = null
    used.classList.remove('dropping')
    render()
  }
  used.addEventListener('dragstart', (e) => {
    const t = tileOf(e)
    if (t?.dataset.slot === undefined) return
    const slot = Number(t.dataset.slot)
    dragging = { slot }
    selectDragged(app.threads[slot])
    order = Array.from({ length: app.colors }, (_, i) => i)
    e.dataTransfer!.effectAllowed = 'move'
    e.dataTransfer!.setData('text/plain', app.threads[slot])
    // after the drag image is taken from it
    requestAnimationFrame(() => t.classList.add('dragSource'))
  })
  list.addEventListener('dragstart', (e) => {
    const yarn = tileOf(e)?.dataset.yarn
    if (!yarn) return
    dragging = { yarn }
    selectDragged(yarn)
    e.dataTransfer!.effectAllowed = 'copy'
    e.dataTransfer!.setData('text/plain', yarn)
    used.classList.add('dropping')
  })
  for (const tiles of [used, list]) tiles.addEventListener('dragend', endDrag)
  used.addEventListener('dragover', (e) => {
    if (!dragging) return
    e.preventDefault()
    const target = tileOf(e)
    if ('slot' in dragging) {
      e.dataTransfer!.dropEffect = 'move'
      // a tile still sliding past the pointer is not where it goes
      if (target?.dataset.slot === undefined || target.getAnimations().length) return
      const over = Number(target.dataset.slot)
      if (over === dragging.slot) return
      // the dragged yarn takes the place of the one under the pointer, which makes room
      const at = order.indexOf(over)
      order = order.filter((s) => s !== (dragging as { slot: number }).slot)
      order.splice(at, 0, dragging.slot)
      showOrder()
    } else {
      e.dataTransfer!.dropEffect = 'copy'
      for (const t of usedTiles()) t.classList.toggle('dropUse', t === target)
    }
  })
  used.addEventListener('dragleave', (e) => {
    if (!used.contains(e.relatedTarget as Node)) for (const t of usedTiles()) t.classList.remove('dropUse')
  })
  used.addEventListener('drop', (e) => {
    if (!dragging) return
    e.preventDefault()
    if ('slot' in dragging) {
      const to = order.indexOf(dragging.slot)
      if (to !== dragging.slot) app.moveSlot(dragging.slot, to)
    } else {
      const to = tileOf(e)?.dataset.slot
      if (to !== undefined) {
        app.useThread(Number(to), dragging.yarn)
        select(dragging.yarn)
      }
    }
    endDrag()
  })

  for (const tiles of [used, list])
    tiles.addEventListener('click', (e) => {
      const yarn = (e.target as HTMLElement).closest<HTMLElement>('[data-yarn]')?.dataset.yarn
      if (!yarn) return
      cursor = allTiles().indexOf(tileOf(e)!)
      select(yarn)
    })
  // the arrows go over the tiles, the pattern's and then the catalog's
  document.addEventListener('keydown', (e) => {
    if (modal.hidden || dragging || e.defaultPrevented || !e.key.startsWith('Arrow')) return
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal.ask:not([hidden])')) return
    if ((e.target as HTMLElement).matches('input, textarea, select')) return
    e.preventDefault()
    const tiles = allTiles()
    // the yarn may be on the pattern and in the catalog: the tile it was selected at
    const from = tiles[cursor]?.dataset.yarn === selected ? cursor : tiles.findIndex((t) => t.dataset.yarn === selected)
    cursor = arrowTo(tiles, from, e.key)
    select(tiles[cursor].dataset.yarn!)
    reveal(allTiles(), cursor, list.parentElement!)
  })
  dragArea(svArea, (x, y) => {
    hsv = { ...hsv, s: x, v: 1 - y }
    fromHsv()
    renderForm()
  })
  dragArea(hueBar, (x) => {
    hsv = { ...hsv, h: Math.min(x * 360, 359.9) }
    fromHsv()
    renderForm()
  })
  hexInput.addEventListener('input', () => {
    const c = normalizeColor(hexInput.value)
    if (!c) return
    hsv = hexToHsv(c)
    recolor(c)
  })
  hexInput.addEventListener('blur', () => renderForm())
  $('yarnNewBtn').addEventListener('click', newYarn)
  $('yarnResetBtn').addEventListener('click', resetYarns)
  deleteBtn.addEventListener('click', deleteYarn)
  addBtn.addEventListener('click', () => {
    if (selected === null || app.catalog.includes(selected)) return
    app.catalog = [...app.catalog, selected]
    render()
  })

  const open = (color: string | null = null) => {
    modal.hidden = false
    select(color)
  }

  const close = () => {
    if (modal.hidden) return
    modal.hidden = true
    app.closed()
  }
  $('yarnsCloseBtn').addEventListener('click', close)

  return {
    open,
    close,
    /** The pattern's yarns changed (their number): show them again. */
    refresh: render,
    get isOpen() {
      return !modal.hidden
    },
  }
}
