// The stitch switcher (a button and its menu), for any bar: hovering a stitch shows every knitted
// view in it for a moment, clicking keeps it. The same setting wherever it is (knit-render.ts).
import { currentStitch, STITCHES, type Stitch, setStitch } from './knit-render.ts'

/** Every switcher on the page, to show the stitch picked in any of them. */
const menus: (() => void)[] = []

export function mountStitchMenu(anchor: HTMLElement) {
  anchor.classList.add('anchor', 'stitchPick')
  anchor.innerHTML = `<button class="act" title="How the stitches look, everywhere"><i class="las la-mitten"></i> <span class="label"></span> <i class="las la-angle-down caret"></i></button>
<ul class="dropdown" role="menu" hidden>${(Object.keys(STITCHES) as Stitch[])
    .map(
      (s) =>
        `<li role="menuitemradio" data-stitch="${s}" title="${STITCHES[s].hint}"><span class="short"><i class="las la-check"></i></span>${STITCHES[s].label}</li>`,
    )
    .join('')}</ul>`
  const button = anchor.querySelector('button')!
  const menu = anchor.querySelector('ul')!
  const label = anchor.querySelector('.label')!

  const show = () => {
    label.textContent = STITCHES[currentStitch()].label
    for (const li of menu.querySelectorAll<HTMLElement>('li'))
      li.ariaChecked = `${li.dataset.stitch === currentStitch()}`
  }
  /** The stitch kept: what a preview goes back to. */
  let kept = currentStitch()
  const toggle = (open = menu.hidden) => {
    menu.hidden = !open
    button.classList.toggle('open', open)
    if (!open && currentStitch() !== kept) setStitch(kept, false)
  }
  button.addEventListener('click', (e) => {
    e.stopPropagation()
    kept = currentStitch()
    toggle()
  })
  menu.addEventListener('mouseover', (e) => {
    const s = (e.target as HTMLElement).closest<HTMLElement>('[data-stitch]')?.dataset.stitch as Stitch | undefined
    if (s) setStitch(s, false)
  })
  menu.addEventListener('mouseleave', () => setStitch(kept, false))
  menu.addEventListener('click', (e) => {
    e.stopPropagation()
    const s = (e.target as HTMLElement).closest<HTMLElement>('[data-stitch]')?.dataset.stitch as Stitch | undefined
    if (!s) return
    kept = s
    setStitch(s)
    toggle(false)
    for (const m of menus) m()
  })
  // a click elsewhere or Escape closes it (and takes back a stitch only hovered)
  document.addEventListener('click', () => toggle(false))
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) toggle(false)
  })
  menus.push(show)
  show()
}
