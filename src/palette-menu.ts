// The palette picker (a button and the menu it opens), for a view's bar: palettes in groups. One
// under the pointer is shown for a moment, clicking keeps it. The view says which there are, and
// draws with them.
import { byLightness, findPalette, type Palette, type PaletteGroup } from './palettes.ts'
import { escapeHtml as esc } from './util.ts'

export interface PaletteMenuHost {
  /** The palettes there are now, by group. */
  groups(): PaletteGroup[]
  /** The id of the one kept. */
  kept(): string | null
  /** Show it for a moment, keeping nothing; the one kept again when it ends. */
  preview(p: Palette): void
  keep(p: Palette): void
  /** The menu opens. */
  opening?(): void
}

const dots = (colors: string[]) =>
  `<span class="dots">${byLightness(colors)
    .map((c) => `<i class="dot" style="background:${c}"></i>`)
    .join('')}</span>`

export function mountPaletteMenu(anchor: HTMLElement, title: string, host: PaletteMenuHost) {
  anchor.classList.add('anchor', 'palettePick')
  anchor.innerHTML = `<button class="act" title="${esc(title)}"></button><div class="paletteMenu" role="menu" hidden></div>`
  const button = anchor.querySelector('button')!
  const menu = anchor.querySelector<HTMLElement>('.paletteMenu')!
  /** The palettes as the menu shows them. */
  let shown: PaletteGroup[] = []
  /** The one under the pointer, if it isn't the one kept. */
  let previewing: string | null = null

  /** The button and the menu say the one kept. */
  const refresh = () => {
    shown = host.groups()
    // nothing to show in one
    if (!shown.length) return
    const kept = findPalette(shown, host.kept())
    button.innerHTML = `${dots(kept.colors)} <span class="label">${esc(kept.name)}</span> <i class="las la-angle-down caret"></i>`
    if (menu.hidden) return
    menu.innerHTML = shown
      .map(
        (g) =>
          `<h3>${esc(g.title)}</h3><ul>${g.items
            .map(
              (p) =>
                `<li role="menuitem" data-id="${esc(p.id)}"${p.id === kept.id ? ' class="selected"' : ''}>${dots(p.colors)}${esc(p.name)}</li>`,
            )
            .join('')}</ul>`,
      )
      .join('')
  }

  const endPreview = () => {
    if (previewing === null) return
    previewing = null
    host.preview(findPalette(shown, host.kept()))
  }

  const toggle = (open = menu.hidden) => {
    if (open === !menu.hidden) return
    if (open) host.opening?.()
    else endPreview()
    menu.hidden = !open
    button.classList.toggle('open', open)
    if (!open) return
    refresh()
    menu.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
  }

  const at = (e: Event) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('li')?.dataset.id
    return id === undefined ? null : findPalette(shown, id)
  }
  button.addEventListener('click', () => toggle())
  menu.addEventListener('mouseover', (e) => {
    const p = at(e)
    if (!p || p.id === previewing) return
    previewing = p.id
    host.preview(p)
  })
  menu.addEventListener('mouseleave', endPreview)
  menu.addEventListener('click', (e) => {
    const p = at(e)
    if (!p) return
    previewing = null
    host.keep(p)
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

  return { refresh, close: () => toggle(false) }
}
