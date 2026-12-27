// A button and the menu it opens, to pick one of a few looks: the one under the pointer is shown for
// a moment, clicking keeps it. The palettes (palette-menu.ts), and the picture's dither and size.
import { menuKeys } from './menu-keys.ts'
import { escapeHtml as esc } from './util.ts'

export interface HoverMenuItem {
  id: string
  /** What it says, as HTML. */
  html: string
  hint?: string
}

export interface HoverMenuHost {
  /** The button's inside, as HTML; its caret is added. */
  button(): string
  /** What there is to pick now, in groups (with a title, or without). */
  groups(): { title?: string; items: HoverMenuItem[] }[]
  /** What picking one does, said at the top of the menu. */
  note?: string
  /** The id of the one kept; none of them, if it isn't in the menu. */
  kept(): string
  /** Show it for a moment, keeping nothing; the one kept again when it ends. */
  preview(id: string): void
  keep(id: string): void
  /** The menu opens. */
  opening?(): void
}

/** `floating`: the menu goes over what scrolls or cuts the button's place, above it if there's more room. */
export function mountHoverMenu(anchor: HTMLElement, title: string, host: HoverMenuHost, floating = false) {
  anchor.classList.add('anchor', 'hoverPick')
  anchor.innerHTML = `<button class="act" title="${esc(title)}"></button><div class="hoverMenu" role="menu" hidden></div>`
  const button = anchor.querySelector('button')!
  const menu = anchor.querySelector<HTMLElement>('.hoverMenu')!
  /** The one under the pointer, if it isn't the one kept. */
  let previewing: string | null = null

  /** The menu as last written. */
  let written = ''
  /** The button and the menu say the one kept. */
  const refresh = () => {
    const kept = host.kept()
    button.innerHTML = `${host.button()} <i class="las la-angle-down caret"></i>`
    if (menu.hidden) return
    const note = host.note ? `<p class="note">${esc(host.note)}</p>` : ''
    const items = host
      .groups()
      .map(
        (g) =>
          `${g.title ? `<h3>${esc(g.title)}</h3>` : ''}<ul>${g.items
            .map(
              (i) =>
                `<li role="menuitem" data-id="${esc(i.id)}"${i.hint ? ` title="${esc(i.hint)}"` : ''}${i.id === kept ? ' class="selected"' : ''}>${i.html}</li>`,
            )
            .join('')}</ul>`,
      )
      .join('')
    // trying one refreshes this too: left as it is, the arrows go on from the one lit
    const html = note + items
    if (html === written) return
    written = html
    menu.innerHTML = html
  }

  const endPreview = () => {
    if (previewing === null) return
    previewing = null
    host.preview(host.kept())
  }

  /** Over the page, by the button. */
  const place = () => {
    const b = button.getBoundingClientRect()
    const below = window.innerHeight - b.bottom
    const up = below < menu.scrollHeight + 16 && b.top > below
    Object.assign(menu.style, {
      position: 'fixed',
      left: `${b.left}px`,
      right: 'auto',
      width: `${b.width}px`,
      minWidth: '0',
      top: up ? 'auto' : `${b.bottom + 4}px`,
      bottom: up ? `${window.innerHeight - b.top + 4}px` : 'auto',
      maxHeight: `${(up ? b.top : below) - 12}px`,
    })
  }

  const toggle = (open = menu.hidden) => {
    if (open === !menu.hidden) return
    if (open) host.opening?.()
    else endPreview()
    menu.hidden = !open
    button.classList.toggle('open', open)
    if (!open) return
    refresh()
    if (floating) place()
    menu.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
  }

  const at = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('li')?.dataset.id
  button.addEventListener('click', () => toggle())
  menu.addEventListener('mouseover', (e) => {
    const id = at(e)
    if (id === undefined || id === previewing) return
    previewing = id
    host.preview(id)
  })
  menu.addEventListener('mouseleave', endPreview)
  menuKeys(menu, 'li')
  menu.addEventListener('click', (e) => {
    const id = at(e)
    if (id === undefined) return
    previewing = null
    host.keep(id)
    toggle(false)
    refresh()
  })
  // a press elsewhere closes it (caught first: some views keep their clicks to themselves)
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!anchor.contains(e.target as Node)) toggle(false)
    },
    true,
  )
  // Escape closes it, and only it: the view under it stays
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || menu.hidden || !menu.getClientRects().length) return
    e.stopImmediatePropagation()
    toggle(false)
  })
  if (floating) {
    // it doesn't follow its button
    window.addEventListener('resize', () => toggle(false))
    document.addEventListener(
      'scroll',
      (e) => {
        if (!menu.contains(e.target as Node)) toggle(false)
      },
      true,
    )
  }

  return { refresh, close: () => toggle(false) }
}
