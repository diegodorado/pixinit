// The ? button at the right of every view's bar, and the panel under it: the view's keys, and what
// the pointer does there. The ? key opens and closes it too (app.ts).
import { closeMenus } from './menu-keys.ts'
import { escapeHtml as esc } from './util.ts'

export interface KeysGroup {
  title?: string
  /** The keys, and what they do. */
  keys: [string, string][]
  note?: string
}

const LOOK: [string, string] = ['S P', 'Stitch, palette']

const LIBRARY: KeysGroup[] = [
  {
    keys: [
      ['Arrows', 'The pattern before, the next one'],
      ['Home End', 'The first, the last'],
      ['Enter', 'Edit (or double click it below)'],
      ['Delete', 'Delete it'],
      LOOK,
      ['F', 'Slideshow, full screen'],
      ['Space', 'In the slideshow: hold it, go on'],
      ['Wheel', 'Zoom (drag moves it, a click fits it)'],
    ],
  },
]

const PICTURE: KeysGroup[] = [
  {
    keys: [
      ['Wheel', 'Zoom the picture (drag moves it)'],
      LOOK,
      ['F', 'Full screen'],
      ['Esc', 'Back, without adding it'],
    ],
  },
  { title: 'Camera', keys: [['Space', 'Snap, live again']] },
  {
    title: 'Movie',
    keys: [
      ['Space', 'Play, pause'],
      ['← →', 'A frame back and on (Shift: a second)'],
    ],
  },
]

const EDIT: KeysGroup[] = [
  {
    title: 'Draw',
    keys: [
      ['1 – 4', 'Color (Shift: change its yarn)'],
      ['B F', 'Pencil, fill'],
      ['[ ]', 'Pencil size'],
      ['Ctrl Z', 'Undo (with Shift: redo); ⌘ on a Mac'],
    ],
  },
  {
    title: 'View',
    keys: [
      ['Wheel', 'Zoom (+ and − too)'],
      ['0', 'Fit'],
      ['Space', 'Held: drag to move around'],
      ['S P R', 'Stitch, palette, size'],
      ['Shift F', 'Full screen'],
      ['Esc', 'Close what’s open'],
    ],
  },
]

const YARNS: KeysGroup[] = [
  {
    keys: [
      ['Arrows', 'Pick a yarn'],
      ['S', 'Stitch'],
      ['Esc', 'Back'],
    ],
  },
]

const MACHINE: KeysGroup[] = [{ keys: [['Esc', 'Back']] }]

const GAMES: KeysGroup[] = [
  {
    keys: [
      ['Arrows', 'Pick a game'],
      ['Enter', 'Play it'],
      ['P', 'Palette'],
      ['Esc', 'Back'],
    ],
  },
]

const GAME: KeysGroup[] = [
  {
    title: 'Game Boy',
    keys: [
      ['Arrows', 'D-pad'],
      ['X', 'A'],
      ['Z', 'B'],
      ['Enter', 'Start'],
      ['Shift', 'Select'],
    ],
  },
  {
    title: 'Here',
    keys: [
      ['Space', 'Pause to capture, play on'],
      ['Wheel', 'Crop closer or wider, at the pointer (or pinch; drag moves it, double click: all)'],
      ['← →', 'Paused: a frame back and on (Shift: ten)'],
      ['Enter', 'Paused: add to the library'],
      ['M', 'Sound on and off'],
      ['S P', 'Stitch and size, palette'],
      ['F', 'Full screen'],
      ['Esc', 'Paused: play on. Playing: back to the games'],
    ],
    note: 'A gamepad works too: its buttons as a Game Boy’s, its top button pauses.',
  },
]

export const KEYS_HELP = { LIBRARY, PICTURE, EDIT, YARNS, MACHINE, GAMES, GAME }

/** `groups`: what to list, asked each time it opens. */
export function mountKeysHelp(anchor: HTMLElement, groups: () => KeysGroup[]) {
  anchor.classList.add('keysHelp')
  anchor.innerHTML = `<button title="Keys (?)" aria-label="Keys"><i class="las la-question-circle"></i></button><div class="keysPane" hidden></div>`
  const button = anchor.querySelector('button')!
  const pane = anchor.querySelector<HTMLElement>('.keysPane')!

  const toggle = (open = pane.hidden) => {
    if (open)
      pane.innerHTML = groups()
        .map(
          (g) =>
            `${g.title ? `<h3>${esc(g.title)}</h3>` : ''}<dl>${g.keys
              .map(([k, does]) => `<dt>${esc(k)}</dt><dd>${esc(does)}</dd>`)
              .join('')}</dl>${g.note ? `<p class="note">${esc(g.note)}</p>` : ''}`,
        )
        .join('')
    pane.hidden = !open
    button.classList.toggle('open', open)
  }
  // not focused by a click: Space and Enter stay the view's
  button.addEventListener('mousedown', (e) => e.preventDefault())
  button.addEventListener('click', () => {
    const open = pane.hidden
    // one panel at a time (some views don't let the click go on to the page, which would close the others)
    closeMenus()
    toggle(open)
  })
  // a press elsewhere closes it (caught first: some buttons keep their clicks to themselves)
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!pane.hidden && !anchor.contains(e.target as Node)) toggle(false)
    },
    true,
  )
  // Escape closes it, and only it: the view under it stays
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || pane.hidden || !pane.getClientRects().length) return
    e.stopImmediatePropagation()
    toggle(false)
  })

  return { close: () => toggle(false) }
}
