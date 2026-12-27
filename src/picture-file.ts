// A picture's file, whatever its format: any the browser can show (PNG, JPG, WebP, AVIF, GIF, BMP,
// SVG…; HEIC and TIFF in Safari only).

/** The long side an SVG is drawn at, in pixels: its own size may be an icon's, or none. */
const SVG_SIDE = 1024

/** Whether a file is a picture: by its type, or its name (HEIC and others may come without a type). */
export const isPicture = (file: { type: string; name: string }) =>
  file.type.startsWith('image/') || (!file.type && /\.(hei[cf]|avif|tiff?|webp|jxl)$/i.test(file.name))

/** Whether a file is a movie, by its type or its name. */
export const isMovie = (file: { type: string; name: string }) =>
  file.type.startsWith('video/') || (!file.type && /\.(mp4|m4v|mov|webm|mkv|ogv)$/i.test(file.name))

/** Why a picture that didn't load may not have. */
export const loadError = (name: string) =>
  /\.(hei[cf]|tiff?|jxl)$/i.test(name)
    ? `This browser can't open ${name}: save it as JPG or PNG first (Safari may open it as it is)`
    : `Could not load ${name}: it's damaged, or not a picture this browser can open`

/** The file as an image to load: itself; an SVG, sized to be drawn large. */
export async function pictureBlob(file: File): Promise<Blob> {
  if (file.type !== 'image/svg+xml') return file
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml')
  const svg = doc.documentElement
  // not an SVG after all: loading it says so
  if (svg.localName !== 'svg') return file
  const box = (svg.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  // without a viewBox, its width and height; without those, what browsers take
  const side = (name: string, missing: number) => {
    const v = svg.getAttribute(name) ?? ''
    return (!v.endsWith('%') && Number.parseFloat(v)) || missing
  }
  const hasBox = box.length === 4 && box[2] > 0 && box[3] > 0
  const w = side('width', hasBox ? box[2] : 300)
  const h = side('height', hasBox ? box[3] : 150)
  if (!hasBox) svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
  const scale = SVG_SIDE / Math.max(w, h)
  svg.setAttribute('width', `${Math.max(1, Math.round(w * scale))}`)
  svg.setAttribute('height', `${Math.max(1, Math.round(h * scale))}`)
  return new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' })
}
