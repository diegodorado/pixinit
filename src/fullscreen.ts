// A view's dialog alone on the whole screen, to perform with: its bars are hidden (CSS, by the class
// `full`), and the pointer and what floats over it go away when left still (`idle`).
import { $ } from './util.ts'

/** The pointer left still this long is out of the way. */
const IDLE_MS = 1500
/** Escape that left the full screen isn't Escape in the view too (some browsers send both). */
const ESCAPE_MS = 300

/** `changed` is called when it goes full screen, and when it leaves. */
export function createFullscreen(
  dialog: HTMLElement,
  buttonId: string,
  failed: (message: string) => void,
  changed?: () => void,
) {
  const button = $<HTMLButtonElement>(buttonId)
  const isOn = () => document.fullscreenElement === dialog
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let leftAt = Number.NEGATIVE_INFINITY
  /** Keeps the screen from sleeping. */
  let awake: Promise<WakeLockSentinel | null> | null = null

  const wake = () => {
    dialog.classList.remove('idle')
    clearTimeout(idleTimer)
    if (isOn()) idleTimer = setTimeout(() => dialog.classList.add('idle'), IDLE_MS)
  }

  const leave = () => {
    if (isOn()) document.exitFullscreen().catch(() => {})
  }
  const toggle = () => {
    if (isOn()) leave()
    else dialog.requestFullscreen().catch(() => failed('Full screen is not allowed here'))
  }

  // where it can't be (an iPhone), it isn't offered
  button.hidden = !document.fullscreenEnabled
  button.addEventListener('click', toggle)
  dialog.addEventListener('pointermove', (e) => {
    // not the moves a browser makes up when what's under the pointer changes
    if (isOn() && (e.movementX || e.movementY)) wake()
  })
  // a tap doesn't move
  dialog.addEventListener('pointerdown', () => {
    if (isOn()) wake()
  })
  document.addEventListener('fullscreenchange', () => {
    const was = dialog.classList.contains('full')
    if (isOn() === was) return
    dialog.classList.toggle('full', isOn())
    wake()
    if (was) {
      leftAt = performance.now()
      awake?.then((lock) => lock?.release())
      awake = null
    } else awake = navigator.wakeLock?.request('screen').catch(() => null) ?? null
    changed?.()
  })

  return {
    get isOn() {
      return isOn()
    },
    toggle,
    leave,
    /** Escape was for the full screen: left by it, or just now. */
    escaped() {
      if (!isOn()) return performance.now() - leftAt < ESCAPE_MS
      leave()
      return true
    },
  }
}
