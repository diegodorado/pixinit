// The welcome screen: what a visit shows first (once per tab, and not when a link opens a pattern),
// with the ways to start: drawing (the pattern from last time, or a blank one), a photo, and once
// you have patterns of your own, the library. Each is shown by a little pixel art, knitted (the
// library by your newest pattern).
import { KnitRenderer } from './knit-render.ts'
import { DEFAULT_ASPECT } from './pattern.ts'
import { $ } from './util.ts'

/** The ways to start, by the data-start of their buttons. */
export interface SplashHost {
  draw(): void
  photo(): void
  library(): void
  /** Your newest pattern (one pixel per stitch) and its stitch ratio, to show the library by; null: none yet. */
  libraryPicture(): { image: ImageData; aspect: number } | null
}

/** A pixel art: rows of characters, each a color of `colors` ('.' the background). */
interface Art {
  rows: string[]
  colors: Record<string, string>
}

const BACKGROUND = '#1c1c1c'

const HEART: Art = {
  rows: [
    '.RR...RR.', //
    'RWWR.RRRR',
    'RWRRRRRRR',
    'RRRRRRRRR',
    'RRRRRRRRR',
    '.RRRRRRR.',
    '..RRRRR..',
    '...RRR...',
    '....R....',
  ],
  colors: { R: '#e8323c', W: '#fafafa' },
}

/** A face, with sunglasses. */
const FACE: Art = {
  rows: [
    '..HHHHHH..', //
    '.HHHHHHHH.',
    'HHHHHHHHHH',
    'HHSSSSSSHH',
    'HSSSSSSSSH',
    'HKWKKKWKKH',
    'HSKKSSKKSH',
    '.SCSSSSCS.',
    '.SSMSSMSS.',
    '..SSMMSS..',
    '...SSSS...',
  ],
  colors: { H: '#7a4a28', S: '#f2c49b', E: '#111111', C: '#f08a8a', M: '#b8323c', K: '#0a0a0a', W: '#fafafa' },
}

/**
 * One pixel of the art is this many stitches across and down: 3 × 2 stitches of 1 × 1.5 are a
 * square, so the art keeps its shape knitted.
 */
const BLOCK_W = 3
const BLOCK_H = 2

/** Stitches across a picture. */
const STITCHES = 60

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))

/** The art centered on a knitted background, `cols` × `rows` stitches. */
const stitchesOf = (art: Art, cols: number, rows: number) => {
  const image = new ImageData(cols, rows)
  const background = rgb(BACKGROUND)
  const x0 = Math.floor((cols - art.rows[0].length * BLOCK_W) / 2)
  const y0 = Math.floor((rows - art.rows.length * BLOCK_H) / 2)
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const ch =
        y < y0 || x < x0 ? undefined : art.rows[Math.floor((y - y0) / BLOCK_H)]?.[Math.floor((x - x0) / BLOCK_W)]
      const color = ch && ch !== '.' ? rgb(art.colors[ch]) : background
      image.data.set([...color, 255], (y * cols + x) * 4)
    }
  return image
}

export function createSplash(app: SplashHost) {
  const el = $('splash')
  const pictures = [...el.querySelectorAll<HTMLCanvasElement>('canvas[data-art]:not([data-art="library"])')].map(
    (canvas) => ({
      knit: new KnitRenderer(canvas),
      art: canvas.dataset.art === 'face' ? FACE : HEART,
    }),
  )
  const libraryCanvas = el.querySelector<HTMLCanvasElement>('canvas[data-art="library"]')!
  const libraryButton = libraryCanvas.closest<HTMLElement>('button')!
  let libraryKnit: KnitRenderer | null = null

  const drawPictures = () => {
    for (const { knit, art } of pictures) {
      const { clientWidth: w, clientHeight: h } = knit.canvas
      if (!w || !h) continue
      const rows = Math.round((STITCHES * h) / (w * DEFAULT_ASPECT))
      knit.draw(stitchesOf(art, STITCHES, rows), w, h)
    }
    // the library: your newest pattern, fitted (and only with one)
    const newest = app.libraryPicture()
    libraryButton.hidden = !newest
    el.querySelector('.starts')!.classList.toggle('three', !!newest)
    if (!newest) return
    const { clientWidth: w, clientHeight: h } = libraryCanvas
    if (!w || !h) return
    libraryKnit ??= new KnitRenderer(libraryCanvas)
    const { image, aspect } = newest
    const fit = Math.min((w * 0.86) / image.width, (h * 0.86) / (image.height * aspect))
    const pw = image.width * fit
    const ph = image.height * aspect * fit
    libraryKnit.draw(image, w, h, { x: (w - pw) / 2, y: (h - ph) / 2, w: pw, h: ph })
  }

  const show = () => {
    el.hidden = false
    // the library's card first, so the others are measured with it in place
    libraryButton.hidden = !app.libraryPicture()
    drawPictures()
  }

  const hide = () => {
    el.hidden = true
  }

  el.addEventListener('click', (e) => {
    const start = (e.target as HTMLElement).closest<HTMLElement>('[data-start]')?.dataset.start as
      | keyof SplashHost
      | undefined
    if (!start) return
    // the page's click closes dropdowns
    e.stopPropagation()
    // a photo: the splash stays while the file is picked (the app hides it when the import opens)
    if (start !== 'photo') hide()
    app[start]()
  })
  window.addEventListener('resize', () => {
    if (!el.hidden) drawPictures()
  })

  return {
    show,
    hide,
    get isOpen() {
      return !el.hidden
    },
  }
}
