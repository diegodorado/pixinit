// The thread picker: a grid of every yarn, floating right of the rail, beside the slot's swatch.
// Hovering a color previews it (swapping with the slot that uses it, if any), clicking keeps it.
// Adding and changing yarns is in the yarns view (yarns-page.ts), opened from the bar.
import { menuKeys } from './menu-keys.ts'
import { pickThread, sortByHue } from './pattern.ts'
import { $ } from './util.ts'

/** The swatches' side, and their columns when they all fit. */
const SWATCH = 48
const COLUMNS = 4
/** Kept free at the window's edges, and for a scrollbar. */
const EDGE = 12
const SCROLLBAR = 16

/** What the picker reads and changes of the app. */
export interface PickerHost {
  readonly threads: string[]
  readonly catalog: string[]
  readonly paletteIndex: number
  /** A preview is on the canvas. */
  readonly previewing: boolean
  /** The yarns as shown: a preview while hovering or editing, else the threads. */
  shownThreads(): string[]
  /** Show these yarns on the canvas for now (null: back to the threads). */
  setPreview(next: string[] | null): void
  selectSlot(slot: number): void
  /** Knit with these yarns (one undo step if they changed). */
  keepThreads(next: string[]): void
}

export function createThreadPicker(app: PickerHost) {
  const threadPicker = $('threadPicker')
  const threadSwatches = $('threadSwatches')
  const paletteBtns = [0, 1, 2, 3].map((i) => $(`paletteBtn${i}`))

  /** Catalog swatches as a color chart (grays, then by hue). */
  const renderSwatches = () => {
    threadSwatches.innerHTML = sortByHue(app.catalog)
      .map((c) => `<button class="swatch" data-thread="${c}" style="background-color:${c}"></button>`)
      .join('')
  }

  const updateThreadPicker = () => {
    if (threadPicker.hidden) return
    const current = app.shownThreads()[app.paletteIndex]
    for (const swatch of threadSwatches.children as HTMLCollectionOf<HTMLElement>) {
      swatch.classList.toggle('selected', swatch.dataset.thread === current)
    }
  }

  const openThreadPicker = (slot: number) => {
    app.selectSlot(slot)
    threadPicker.hidden = false
    // beside the swatch it changes
    threadPicker.style.top = `${paletteBtns[slot].offsetTop}px`
    paletteBtns.forEach((btn, i) => btn.classList.toggle('open', i === slot))
    renderSwatches()
    updateThreadPicker()
    place()
    threadSwatches.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
  }

  /** As many columns as it takes to fit the window under the swatch; no room for more: it scrolls. */
  const place = () => {
    if (threadPicker.hidden) return
    const n = threadSwatches.children.length
    const { left, top } = threadPicker.getBoundingClientRect()
    const rows = Math.max(1, Math.floor((window.innerHeight - top - EDGE) / SWATCH))
    const room = Math.max(1, Math.floor((window.innerWidth - left - EDGE - SCROLLBAR) / SWATCH))
    const cols = Math.min(room, Math.max(COLUMNS, Math.ceil(n / rows)))
    threadSwatches.style.gridTemplateColumns = `repeat(${cols}, ${SWATCH}px)`
    threadPicker.style.maxHeight = `${rows * SWATCH}px`
    threadPicker.style.overflowY = Math.ceil(n / cols) > rows ? 'scroll' : ''
  }
  window.addEventListener('resize', place)

  const closeThreadPicker = () => {
    if (threadPicker.hidden) return
    threadPicker.hidden = true
    paletteBtns.forEach((btn) => btn.classList.remove('open'))
    if (app.previewing) app.setPreview(null)
  }

  const pickThreadColor = (thread: string) => {
    app.keepThreads(pickThread(app.threads, app.paletteIndex, thread))
    closeThreadPicker()
  }

  /** A press that started in the picker; its click must not close the picker, wherever it ends. */
  let pointerFromPicker = false

  // ---- listeners

  const swatchThread = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('.swatch')?.dataset.thread ?? null
  // clicks inside the picker (including drags that end outside it) don't close it
  threadPicker.addEventListener('click', (e) => e.stopPropagation())
  threadPicker.addEventListener('pointerdown', () => (pointerFromPicker = true))
  threadSwatches.addEventListener('click', (e) => {
    const thread = swatchThread(e)
    if (thread !== null) pickThreadColor(thread)
  })
  threadSwatches.addEventListener('mouseover', (e) => {
    const thread = swatchThread(e)
    if (thread !== null) app.setPreview(pickThread(app.threads, app.paletteIndex, thread))
  })
  threadSwatches.addEventListener('mouseleave', () => app.setPreview(null))
  menuKeys(threadPicker, '.swatch')

  return {
    open: openThreadPicker,
    close: closeThreadPicker,
    /** Mark the slot's yarn (after the slot or its yarn changed). */
    update: updateThreadPicker,
    /** Escape closes it. */
    escape: () => closeThreadPicker(),
    /** A click on the page: closes the picker, unless the press began inside it. */
    clickOutside: () => {
      if (!pointerFromPicker) closeThreadPicker()
      pointerFromPicker = false
    },
  }
}
