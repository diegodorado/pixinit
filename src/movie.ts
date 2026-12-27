// A movie as a picture to import: its frames drawn on a canvas, as the camera's (camera.ts), which
// the importer redraws at every new frame while it plays, in a loop. Paused, the frame shown is the
// picture, and another can be looked for: anywhere (seek) or frame by frame (step).

/** The importer works a picture at 384 pixels on its long side: more is copied for nothing. */
const MAX_SIDE = 640
/** How long a frame lasts until it's known. */
const FRAME_S = 1 / 30
/** A frame looked for is shown by now, whether or not the browser said so. */
const SEEK_FALLBACK_MS = 80
const LOAD_TIMEOUT_MS = 15000
/** Whether the browser says when it shows a frame, and which. */
const TELLS_FRAMES = 'requestVideoFrameCallback' in HTMLVideoElement.prototype

export interface Movie {
  /** The frame the importer reads. */
  readonly canvas: HTMLCanvasElement
  readonly isOn: boolean
  readonly playing: boolean
  /** Where the frame shown is, and how long the movie is, in seconds. */
  readonly time: number
  readonly duration: number
  /** Open a file, on its first frame; false if another was opened (or this one closed) meanwhile. */
  open(file: Blob): Promise<boolean>
  play(): void
  /** Stop on the frame shown. */
  pause(): void
  /** Pause on the frame at `time`. */
  seek(time: number): void
  /** Pause on the frame `n` after the one shown (before it, if negative). */
  step(n: number): void
  stop(): void
}

/** `frame` is called at every new frame drawn on the canvas, `changed` when it plays or pauses. */
export function createMovie(frame: () => void, changed: () => void): Movie {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')!
  let video: HTMLVideoElement | null = null
  let url = ''
  let playing = false
  /** When the frame shown starts. */
  let time = 0
  let frameTime = FRAME_S
  let measured = false
  /** The last frame the browser showed: its time, and how many it had shown by then. */
  let last: { mediaTime: number; presentedFrames: number } | null = null
  /** The frame at `time` is the one on the canvas. */
  let drawn = false
  /** Where to look next, once the frame being looked for is found. */
  let wanted: number | null = null
  let fallback: ReturnType<typeof setTimeout> | undefined
  /** Bumped at every open and stop: what the old one was waiting for is dropped. */
  let run = 0

  const grab = (v: HTMLVideoElement) => {
    const scale = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight))
    const w = Math.max(1, Math.round(v.videoWidth * scale))
    const h = Math.max(1, Math.round(v.videoHeight * scale))
    // resized only when it changes (resizing clears it)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    } else context.clearRect(0, 0, w, h)
    context.drawImage(v, 0, 0, w, h)
  }

  const middle = (t: number, v: HTMLVideoElement) =>
    Math.max(0, Math.min(t + frameTime / 2, v.duration - frameTime / 4))

  /** Go to a time; while still on the way to another, only the last one asked for counts. */
  const goTo = (t: number) => {
    if (!video) return
    if (video.seeking) wanted = t
    else video.currentTime = t
  }

  /** A new frame is there to draw. */
  const show = (v: HTMLVideoElement) => {
    clearTimeout(fallback)
    grab(v)
    frame()
  }

  /** Every frame the browser shows, playing or looked for. */
  const watch = (v: HTMLVideoElement, id: number) => {
    if (!TELLS_FRAMES) {
      const poll = () => {
        if (id !== run) return
        if (playing && v.readyState >= 2) {
          time = v.currentTime
          show(v)
        }
        requestAnimationFrame(poll)
      }
      requestAnimationFrame(poll)
      return
    }
    const next = (_: number, meta: VideoFrameCallbackMetadata) => {
      if (id !== run) return
      v.requestVideoFrameCallback(next)
      // how long a frame lasts isn't told: the shortest time between two shown
      if (playing && last) {
        const lasts = (meta.mediaTime - last.mediaTime) / (meta.presentedFrames - last.presentedFrames)
        if (lasts > 1 / 250 && lasts < 1 && (!measured || lasts < frameTime)) {
          frameTime = lasts
          measured = true
        }
      }
      const again = !playing && last !== null && Math.abs(meta.mediaTime - time) < 1e-4
      last = meta
      // still on the way to the one asked for last
      if (wanted !== null) return
      clearTimeout(fallback)
      // paused where it was: drawn already
      if (again && drawn) return
      time = meta.mediaTime
      drawn = true
      show(v)
    }
    v.requestVideoFrameCallback(next)
  }
  const stop = () => {
    run++
    clearTimeout(fallback)
    video?.pause()
    video?.removeAttribute('src')
    video?.load()
    if (url) URL.revokeObjectURL(url)
    video = null
    url = ''
    playing = false
    wanted = null
    last = null
  }

  /** Until `event`, or an error. */
  const until = (v: HTMLVideoElement, event: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), LOAD_TIMEOUT_MS)
      const settle = (f: () => void) => () => {
        clearTimeout(timer)
        f()
      }
      v.addEventListener(event, settle(resolve), { once: true })
      v.addEventListener(
        'error',
        settle(() => reject(new Error(v.error?.message || 'not playable'))),
        { once: true },
      )
    })

  let opening = 0
  const open = async (file: Blob) => {
    const mine = ++opening
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.loop = true
    v.preload = 'auto'
    const src = URL.createObjectURL(file)
    try {
      const loaded = until(v, 'loadeddata')
      v.src = src
      await loaded
      if (!v.videoWidth) throw new Error('no picture in it')
      // recorded by a browser, it may not say how long it is: known once its end was looked for
      if (!Number.isFinite(v.duration)) {
        for (const t of [1e7, 0]) {
          const there = until(v, 'seeked')
          v.currentTime = t
          await there
        }
      }
    } catch (e) {
      URL.revokeObjectURL(src)
      throw e
    }
    if (mine !== opening) {
      URL.revokeObjectURL(src)
      return false
    }
    // the one before it plays until this one is ready
    stop()
    video = v
    url = src
    time = 0
    frameTime = FRAME_S
    measured = false
    grab(v)
    drawn = true
    v.addEventListener('seeked', () => {
      if (v !== video) return
      if (wanted !== null) {
        const t = wanted
        wanted = null
        v.currentTime = t
        return
      }
      if (playing) return
      clearTimeout(fallback)
      if (!drawn)
        fallback = setTimeout(() => {
          drawn = true
          show(v)
        }, SEEK_FALLBACK_MS)
    })
    watch(v, run)
    return true
  }

  const pause = () => {
    if (!video || !playing) return
    playing = false
    video.pause()
    // the video may be a frame ahead of what was seen: back on it
    goTo(middle(time, video))
    changed()
  }

  const seek = (t: number) => {
    if (!video) return
    pause()
    time = Math.max(0, Math.min(t, video.duration))
    drawn = false
    goTo(Math.min(time, video.duration - frameTime / 4))
  }

  return {
    canvas,
    get isOn() {
      return video !== null
    },
    get playing() {
      return playing
    },
    get time() {
      return time
    },
    get duration() {
      return video?.duration ?? 0
    },
    open,
    play() {
      if (!video || playing) return
      playing = true
      wanted = null
      last = null
      const v = video
      // not let (or stopped before it began): paused, then
      v.play().catch(() => {
        if (v !== video || !playing) return
        playing = false
        changed()
      })
      changed()
    },
    pause,
    seek,
    step(n) {
      if (!video) return
      pause()
      const t = Math.max(0, Math.min(time + n * frameTime, video.duration - frameTime / 2))
      if (Math.abs(t - time) < frameTime / 4) return
      time = t
      drawn = false
      goTo(middle(t, video))
    },
    stop() {
      opening++
      stop()
    },
  }
}
