// The welcome screen: what a visit shows first (once per tab, and not when a link opens a pattern),
// with the ways to start: a blank pattern, a photo, the gallery, or the pattern from last time.
import { type PatternState, toRgba } from './pattern.ts'
import { $, getContext } from './util.ts'

/** The ways to start, by the data-start of their buttons. */
export interface SplashHost {
  blank(): void
  photo(): void
  gallery(): void
  continue(): void
}

/** The last pattern's preview height, in CSS pixels. */
const THUMB_HEIGHT = 48

export function createSplash(app: SplashHost) {
  const el = $('splash')
  const continueBtn = $('splashContinue')
  const thumb = $<HTMLCanvasElement>('splashThumb')
  const info = $('splashContinueInfo')

  /** Show it, with Continue when there is a pattern from last time. */
  const show = (kept: PatternState | null) => {
    el.hidden = false
    continueBtn.hidden = kept === null
    if (!kept) return
    info.textContent = `· ${kept.width} × ${kept.height}, ${kept.colors} colors`
    // its stitches at their knitted shape
    thumb.width = kept.width
    thumb.height = kept.height
    thumb.style.height = `${THUMB_HEIGHT}px`
    thumb.style.width = `${Math.round((THUMB_HEIGHT * kept.width) / (kept.height * kept.aspect))}px`
    const context = getContext(thumb)
    const image = context.createImageData(kept.width, kept.height)
    toRgba(kept.cells, kept.threads, image.data)
    context.putImageData(image, 0, 0)
  }

  const hide = () => {
    el.hidden = true
  }

  el.addEventListener('click', (e) => {
    const start = (e.target as HTMLElement).closest<HTMLElement>('[data-start]')?.dataset.start as
      | keyof SplashHost
      | undefined
    if (!start) return
    // the page's click closes dropdowns: not the gallery this opens
    e.stopPropagation()
    // a photo: the splash stays while the file is picked (the app hides it when the import opens)
    if (start !== 'photo') hide()
    app[start]()
  })

  return {
    show,
    hide,
    get isOpen() {
      return !el.hidden
    },
  }
}
