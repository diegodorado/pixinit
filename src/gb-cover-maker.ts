// Asks the worker (gb-cover-worker.ts) for covers, one at a time. A game that breaks the emulator or
// never ends takes the worker with it: the next one gets a new one.

/** Longer than any game takes, on a slow computer too. */
const TIMEOUT_MS = 30_000

export function createCoverMaker() {
  let worker: Promise<Worker> | null = null

  const stop = () => {
    worker?.then(
      (w) => w.terminate(),
      () => {},
    )
    worker = null
  }

  const start = () =>
    new Promise<Worker>((resolve, reject) => {
      const w = new Worker(new URL('./gb-cover-worker.ts', import.meta.url), { type: 'module' })
      const fail = () => {
        w.terminate()
        reject(new Error('Covers cannot be made'))
      }
      w.onerror = fail
      w.onmessage = (e) => (e.data === 'ready' ? resolve(w) : fail())
    })

  /** The title screen of a game, null if it has none; it fails if the emulator can't be loaded. */
  const make = async (rom: Blob | ArrayBuffer): Promise<Uint8Array | null> => {
    worker ??= start()
    let w: Worker
    try {
      w = await worker
    } catch (e) {
      worker = null
      throw e
    }
    return new Promise((resolve) => {
      const done = (cover: Uint8Array | null) => {
        clearTimeout(timer)
        resolve(cover)
      }
      const broken = () => {
        stop()
        done(null)
      }
      const timer = setTimeout(broken, TIMEOUT_MS)
      w.onerror = broken
      w.onmessage = (e) => (e.data === 'broken' ? broken() : done(e.data))
      w.postMessage(rom)
    })
  }

  return { make, stop }
}
