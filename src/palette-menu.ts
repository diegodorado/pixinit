// The palette picker, for a view's bar: palettes in groups, in a menu that shows the one under the
// pointer (hover-menu.ts). The view says which there are, and draws with them.
import { mountHoverMenu } from './hover-menu.ts'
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
  /** What picking one does, said at the top of the menu. */
  note?: string
  /** The menu opens. */
  opening?(): void
}

const dots = (colors: string[]) =>
  `<span class="dots">${byLightness(colors)
    .map((c) => `<i class="dot" style="background:${c}"></i>`)
    .join('')}</span>`

export function mountPaletteMenu(anchor: HTMLElement, title: string, host: PaletteMenuHost) {
  /** The palettes as the menu shows them. */
  let shown: PaletteGroup[] = []
  const kept = () => findPalette(shown, host.kept())
  anchor.classList.add('palettePick')
  const menu = mountHoverMenu(anchor, `${title} (P)`, {
    button: () => `${dots(kept().colors)} <i class="las la-palette"></i>`,
    note: host.note,
    groups: () =>
      shown.map((g) => ({
        title: g.title,
        items: g.items.map((p) => ({ id: p.id, html: `${dots(p.colors)}${esc(p.name)}` })),
      })),
    kept: () => kept().id,
    preview: (id) => host.preview(findPalette(shown, id)),
    keep: (id) => host.keep(findPalette(shown, id)),
    opening: () => {
      host.opening?.()
      shown = host.groups()
    },
  })
  return {
    close: menu.close,
    refresh: () => {
      shown = host.groups()
      // nothing to show in one
      if (shown.length) menu.refresh()
    },
  }
}
