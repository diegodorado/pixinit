// The webcam as a picture to import: its frames drawn on a canvas (mirrored or not), which the
// importer holds like any picture and redraws at every new frame while live. Snapped, the canvas
// keeps the last frame and the importer works on it as on a photo.

export interface Camera {
  /** The frame the importer reads. */
  readonly canvas: HTMLCanvasElement
  readonly isOn: boolean
  /** New frames come in (not snapped). */
  live: boolean
  /** Drawn as in a mirror (the front camera's default). */
  mirror: boolean
  /** The cameras there are, once one was allowed; and the one in use. */
  readonly devices: MediaDeviceInfo[]
  readonly deviceId: string | null
  start(deviceId?: string): Promise<void>
  stop(): void
}

/** `frame` is called at every new frame drawn on the canvas. */
export function createCamera(frame: () => void): Camera {
  const canvas = document.createElement('canvas')
  // drawn on by the GPU (from the video, fast); the importer draws it smaller before reading it
  const context = canvas.getContext('2d')!
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  let stream: MediaStream | null = null
  let devices: MediaDeviceInfo[] = []
  let deviceId: string | null = null
  let live = true
  let mirror = true
  /** Bumped at every start and stop: an old loop sees it and ends. */
  let run = 0

  const grab = () => {
    const w = video.videoWidth
    const h = video.videoHeight
    if (!w || !h) return false
    // resized only when it changes (resizing clears it)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    context.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? w : 0, 0)
    context.drawImage(video, 0, 0, w, h)
    return true
  }

  const loop = (id: number) => {
    if (id !== run || !stream) return
    if (live && video.readyState >= 2 && grab()) frame()
    // the next new frame (or the next screen frame where that isn't known)
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(() => loop(id))
    else requestAnimationFrame(() => loop(id))
  }

  const stop = () => {
    run++
    for (const track of stream?.getTracks() ?? []) track.stop()
    stream = null
    video.srcObject = null
  }

  const start = async (id?: string) => {
    stop()
    const mine = run
    const s = await navigator.mediaDevices.getUserMedia({
      // the importer works a picture at 384 pixels on its long side: more is copied for nothing
      video: {
        ...(id ? { deviceId: { exact: id } } : { facingMode: 'user' }),
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    })
    // stopped (or started again) while asking
    if (mine !== run) {
      for (const track of s.getTracks()) track.stop()
      return
    }
    stream = s
    const settings = s.getVideoTracks()[0]?.getSettings()
    deviceId = settings?.deviceId ?? null
    // a camera facing away isn't a mirror
    if (settings?.facingMode === 'environment') mirror = false
    video.srcObject = s
    await video.play()
    // the first frame, before the importer opens on it
    await new Promise<void>((resolve) => {
      const check = () => (video.videoWidth ? resolve() : requestAnimationFrame(check))
      check()
    })
    grab()
    live = true
    // their names only show once a camera was allowed
    devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
    loop(mine)
  }

  return {
    canvas,
    get isOn() {
      return !!stream
    },
    get live() {
      return live
    },
    set live(on) {
      live = on
    },
    get mirror() {
      return mirror
    },
    set mirror(on) {
      if (on === mirror) return
      mirror = on
      // snapped: the frame held turns over too
      if (!live && canvas.width) {
        const copy = document.createElement('canvas')
        copy.width = canvas.width
        copy.height = canvas.height
        copy.getContext('2d')!.drawImage(canvas, 0, 0)
        context.setTransform(-1, 0, 0, 1, canvas.width, 0)
        context.drawImage(copy, 0, 0)
        frame()
      }
    },
    get devices() {
      return devices
    },
    get deviceId() {
      return deviceId
    },
    start,
    stop,
  }
}
