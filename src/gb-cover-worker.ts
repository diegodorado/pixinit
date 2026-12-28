// Covers made apart from the page: an emulator of its own (binjgb runs one game at a time, and one may
// be playing), and nothing on the page waits for it.
import type { Binjgb } from './gb-core.ts'
import { makeCover } from './gb-cover.ts'

const base = `${import.meta.env.BASE_URL}gb/`
// it prints each game's header
console.log = () => {}

const load = async (): Promise<Binjgb> => {
  const r = await fetch(`${base}binjgb.js`)
  if (!r.ok) throw new Error('The Game Boy could not be loaded')
  // a script for a page: run as one, it leaves `Binjgb` behind
  // biome-ignore lint/security/noGlobalEval: our own file, and a module worker has no importScripts
  globalThis.eval(await r.text())
  const { Binjgb: start } = globalThis as unknown as Pick<Window, 'Binjgb'>
  return start!({ locateFile: (path) => base + path })
}

const ready = load()
ready.then(
  () => postMessage('ready'),
  () => postMessage('failed'),
)

addEventListener('message', async (e: MessageEvent<Blob | ArrayBuffer>) => {
  try {
    const m = await ready
    postMessage(makeCover(m, await new Response(e.data).arrayBuffer()))
  } catch {
    postMessage('broken')
  }
})
