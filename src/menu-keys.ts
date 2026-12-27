// The arrow keys, on what is picked from: every open menu (moving over its items as the pointer
// would, so they're previewed the same; Enter picks, as a click), and grids like the yarns view's.

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']

/**
 * The item an arrow goes to from `from` (-1: none yet), by where they are on the page. Left and
 * right follow the order, up and down go to the nearest one in the next row. A list goes around,
 * and in a single row up and down are left and right. The same one if there's nowhere to go.
 */
export function arrowTo(items: HTMLElement[], from: number, key: string): number {
  const last = items.length - 1
  const back = key === 'ArrowUp' || key === 'ArrowLeft'
  if (from < 0) return back ? last : 0
  const rects = items.map((i) => i.getBoundingClientRect())
  const sideways = key === 'ArrowLeft' || key === 'ArrowRight'
  const oneColumn = rects.every((r) => Math.abs(r.left - rects[0].left) < 1)
  const oneRow = rects.every((r) => Math.abs(r.top - rects[0].top) < 1)
  if (oneColumn && sideways) return from
  if (oneColumn || oneRow) return (from + (back ? last : 1)) % items.length
  if (sideways) return Math.min(last, Math.max(0, from + (back ? -1 : 1)))
  const at = rects[from]
  const away = (r: DOMRect) => (back ? at.top - r.top : r.top - at.top)
  let best = from
  rects.forEach((r, i) => {
    if (away(r) < 1) return
    const closer = away(r) - away(rects[best])
    if (
      best === from ||
      closer < -1 ||
      (closer < 1 && Math.abs(r.left - at.left) < Math.abs(rects[best].left - at.left))
    )
      best = i
  })
  return best
}

/** Scroll to `items[at]`; in the first or the last row, all the way: what's over or under it shows too. */
export function reveal(items: HTMLElement[], at: number, scroller: HTMLElement) {
  const tops = items.map((i) => i.getBoundingClientRect().top)
  if (tops[at] < Math.min(...tops) + 1) scroller.scrollTop = 0
  else if (tops[at] > Math.max(...tops) - 1) scroller.scrollTop = scroller.scrollHeight
  else items[at]?.scrollIntoView({ block: 'nearest' })
}

/** Close whatever is open, as a click on the page would. */
export function closeMenus() {
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  document.body.click()
}

interface Menu {
  el: HTMLElement
  items: string
}
/** Every menu, the last one opened at the end. */
const menus: Menu[] = []
/** The keys moved last: what scrolls under a still pointer isn't hovered. */
let keyed = false

const itemsOf = (m: Menu) =>
  [...m.el.querySelectorAll<HTMLElement>(m.items)].filter((i) => i.ariaDisabled !== 'true' && !i.matches(':disabled'))
const setActive = (m: Menu, item: Element | null) => {
  for (const i of m.el.querySelectorAll('.active')) if (i !== item) i.classList.remove('active')
  item?.classList.add('active')
}

/** The keys on `el` while it's open (not `hidden`): `items` selects what can be picked in it. */
export function menuKeys(el: HTMLElement, items: string) {
  const menu: Menu = { el, items }
  menus.push(menu)
  new MutationObserver(() => {
    setActive(menu, null)
    if (el.hidden) return
    menus.splice(menus.indexOf(menu), 1)
    menus.push(menu)
  }).observe(el, { attributeFilter: ['hidden'] })
  el.addEventListener(
    'mouseover',
    (e) => {
      if (e.isTrusted && keyed) e.stopPropagation()
      else setActive(menu, (e.target as HTMLElement).closest(items))
    },
    true,
  )
  el.addEventListener('mouseleave', () => {
    if (!keyed) setActive(menu, null)
  })
}

window.addEventListener(
  'mousemove',
  (e) => {
    if (e.movementX || e.movementY) keyed = false
  },
  true,
)

// caught first: the view under an open menu has its own arrows and Enter
window.addEventListener(
  'keydown',
  (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !(e.key === 'Enter' || ARROWS.includes(e.key))) return
    const menu = [...menus].reverse().find((m) => !m.el.hidden && m.el.getClientRects().length)
    // a slider in the panel keeps its keys
    if (!menu || (e.target as HTMLElement).matches('input[type=range]')) return
    e.preventDefault()
    e.stopImmediatePropagation()
    const items = itemsOf(menu)
    if (!items.length) return
    const active = items.findIndex((i) => i.classList.contains('active'))
    const from = active >= 0 ? active : items.findIndex((i) => i.classList.contains('selected'))
    if (e.key === 'Enter') {
      if (!e.repeat) items[from]?.click()
      return
    }
    keyed = true
    const item = items[arrowTo(items, from, e.key)]
    item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    item.scrollIntoView({ block: 'nearest' })
  },
  true,
)

/**
 * The keys on a panel of settings while it's open (not `hidden`): up and down go over its `rows`,
 * left and right change the one lit (`fine`: with Shift), Enter closes it. A field typed in keeps
 * its own. Returns what lights a row (-1: none).
 */
export function rowKeys(
  pane: HTMLElement,
  rows: HTMLElement[],
  change: (row: number, by: 1 | -1, fine: boolean) => void,
  close: () => void,
) {
  const light = (row: number) => {
    rows.forEach((r, i) => r.classList.toggle('active', i === row))
    rows[row]?.scrollIntoView({ block: 'nearest' })
  }
  // the keys go on from the slider dragged
  pane.addEventListener('input', (e) => light(rows.findIndex((r) => r.contains(e.target as Node))))
  // caught first: the view under it has its own arrows and Enter
  window.addEventListener(
    'keydown',
    (e) => {
      if (pane.hidden || !pane.getClientRects().length || e.ctrlKey || e.metaKey || e.altKey) return
      if ((e.target as HTMLElement).matches('input:not([type=range]), textarea, select')) return
      const vertical = { ArrowUp: -1, ArrowDown: 1 }[e.key]
      const sideways = ({ ArrowLeft: -1, ArrowRight: 1 } as const)[e.key as 'ArrowLeft' | 'ArrowRight']
      if (!vertical && !sideways && e.key !== 'Enter') return
      e.preventDefault()
      e.stopImmediatePropagation()
      const at = rows.findIndex((r) => r.classList.contains('active'))
      if (e.key === 'Enter') close()
      else if (vertical) light(at < 0 ? 0 : (at + vertical + rows.length) % rows.length)
      else {
        light(Math.max(0, at))
        change(Math.max(0, at), sideways, e.shiftKey)
      }
    },
    true,
  )
  return light
}
