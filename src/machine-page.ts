// The machine page, in three columns:
//   Connection: the cable and the port (and what to do on an error)
//   Library:    every pattern; click the ones to send (a Brother takes several, in the order picked)
//   To send:    what the machine gets, each with its number (901, 902, …) and the one selected to
//               knit; Load (551), then knitting. A pattern too big for the memory goes alone.
// Nothing is read back from the machine here: saving its memory (552) is for the command line.
import { Brother, type BrotherEvent } from './machines/brother.ts'
import { bytesNeeded, FIRST_NUMBER, freeBytes, MAX_PATTERNS, memoryOf } from './machines/brother/compose.ts'
import { discErrorsHtml } from './machines/brother/errors.ts'
import { fromSlots, type Pattern } from './machines/brother/pattern.ts'
import type { KnitPattern, Machine, StatusLevel } from './machines/types.ts'
import type { Library, LibraryItem } from './library.ts'
import { toRgba } from './pattern.ts'
import { escapeHtml as esc, fileStamp } from './util.ts'

export interface MachinePageOptions {
  modal: HTMLElement
  machines: Machine[]
  library: Library
  /** The library pattern on the canvas (null: a new one, not kept yet). */
  current(): string | null
  /** Ask for a serial port and connect the machine to it; false if none was picked. */
  connect(machine: Machine): Promise<boolean>
  /** Put the canvas's latest change into the library now (it's otherwise a moment later). */
  flush(): void
  /** Connection changed: the toolbar follows. */
  changed(): void
  /** Called once it closes (Done, Escape, or the app switching views). */
  closed?(): void
}

/** What was made ready for the machine to load, as it was then. */
interface Served {
  tracks: number
  /** Sent alone (one pattern over its tracks), not as a memory. */
  alone: boolean
  /** The pattern selected to knit: its number in the memory (null: sent alone) and colors. */
  knit: { number: number | null; name: string; colors: number }
  track: number
  sent: number
  total: number
  loaded: number[]
}

interface LinkState {
  load: Served | null
  /** The machine sent a command since the load was ready. */
  talking: boolean
  /** No word from the machine a while after the load was ready. */
  quiet: boolean
  lastCommand: string
  error: string | null
  busy: boolean
}

/** After this long with no word from the machine, suggest checking the cable. */
const QUIET_HINT_MS = 15000
const ROW_PREVIEW = 48
const CARD_PREVIEW = 120
/** How long a card takes to slide to its new place while dragging. */
const SLIDE_MS = 160

const keys = (ks: string[]) => `<span class="keys">${ks.map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span>`
const kb = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1)} KB`)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const progressBar = (sent: number, total: number) =>
  `<div class="progress"><span style="width:${total ? Math.min(100, (100 * sent) / total) : 0}%"></span></div>`

/** A library pattern as the machine stores it (a multicolor one: a row per color). */
const machinePattern = (it: LibraryItem): Pattern =>
  fromSlots(it.state.width, it.state.height, it.state.cells, it.state.colors)

const knitPattern = (it: LibraryItem): KnitPattern => ({
  width: it.state.width,
  height: it.state.height,
  indexes: it.state.cells.slice(),
  colors: it.state.colors,
  threads: it.state.threads.slice(0, it.state.colors),
  aspect: it.state.aspect,
})

/** Why a pattern can't go in a memory at all (null: it can); it can still be sent alone. */
const tooBig = (m: Brother, p: Pattern) =>
  p.height > 999
    ? `${p.height} knitted rows, the memory takes 999`
    : bytesNeeded(p) > freeBytes(m.model)
      ? `needs ${kb(bytesNeeded(p))}, the memory has ${kb(freeBytes(m.model))}`
      : null

export function createMachinePage(o: MachinePageOptions) {
  const body = o.modal.querySelector<HTMLElement>('#machineBody')!
  const closeBtn = o.modal.querySelector<HTMLButtonElement>('#machineCloseBtn')!
  const messageEl = o.modal.querySelector<HTMLElement>('#machineMsg')!
  const { library } = o

  let machine: Machine | null = null
  /** The error list stays open across redraws. */
  let errorsOpen = false
  let quietTimer = 0

  // ---- what to send, per machine, kept between visits ----

  const sendKey = (m: Machine) => `send:${m.id}`
  const knitKey = (m: Machine) => `knit:${m.id}`

  /** The patterns picked to send, in order (gone ones dropped). */
  const picked = (m: Machine): LibraryItem[] => {
    let ids: string[] = []
    try {
      ids = JSON.parse(localStorage.getItem(sendKey(m)) ?? '[]')
    } catch {
      // unreadable: none
    }
    return ids.map((id) => library.get(id)).filter((i): i is LibraryItem => i !== undefined)
  }
  const setPicked = (m: Machine, ids: string[]) => localStorage.setItem(sendKey(m), JSON.stringify(ids))

  /** Which of the picked patterns is selected to knit (its index; the first by default). */
  const knitIndex = (m: Machine, items: LibraryItem[]) =>
    Math.max(
      0,
      items.findIndex((i) => i.id === localStorage.getItem(knitKey(m))),
    )

  /** Bytes the picked patterns take. */
  const usedBytes = (items: LibraryItem[]) => items.reduce((n, i) => n + bytesNeeded(machinePattern(i)), 0)

  const links = new Map<string, LinkState>()
  const link = (m: Machine) => {
    if (!links.has(m.id))
      links.set(m.id, { load: null, talking: false, quiet: false, lastCommand: '', error: null, busy: false })
    return links.get(m.id)!
  }

  const startQuietTimer = (s: LinkState) => {
    clearTimeout(quietTimer)
    s.quiet = false
    quietTimer = window.setTimeout(() => {
      s.quiet = true
      refresh()
    }, QUIET_HINT_MS)
  }

  /** What the next 'ready' or 'memoryReady' is about: set just before serving. */
  let serving: Pick<Served, 'alone' | 'knit'> | null = null

  const onEvent = (m: Brother, e: BrotherEvent) => {
    const s = link(m)
    switch (e.type) {
      case 'connected':
        s.error = null
        break
      case 'disconnected':
        s.load = null
        s.talking = false
        break
      case 'memoryReady':
      case 'ready': {
        const tracks = e.type === 'ready' ? e.tracks : 1
        const what = serving ?? { alone: e.type === 'ready', knit: { number: null, name: 'The pattern', colors: 2 } }
        s.load = { ...what, tracks, track: 1, sent: 0, total: 0, loaded: [] }
        serving = null
        s.talking = false
        s.error = null
        startQuietTimer(s)
        break
      }
      case 'command':
        s.lastCommand = e.command
        if (s.load && e.command !== '\\r') s.talking = true
        break
      case 'progress':
        if (s.load) Object.assign(s.load, { track: e.track, sent: e.sent, total: e.total })
        s.error = null
        break
      case 'loaded':
        if (s.load && !s.load.loaded.includes(e.track)) s.load.loaded.push(e.track)
        break
      case 'wrongModel':
        s.load = null
        s.error = `The machine answered like a different model than the ${m.model}. Pick the right one above, then load again.`
        break
      case 'error':
        s.error = e.message
        break
    }
    if (m === machine) refresh()
  }
  for (const m of o.machines) if (m instanceof Brother) m.listen((e) => onEvent(m, e))

  // the library changed (a pattern drawn, renamed or deleted): the lists follow
  library.listen(() => refresh())

  // ---- rendering ----

  const refresh = () => {
    if (machine && !o.modal.hidden) render()
  }

  const render = () => {
    const m = machine!
    body.innerHTML = connectionSection(m) + librarySection(m) + sendSection(m)
    body.querySelectorAll<HTMLCanvasElement>('canvas[data-id]').forEach(drawThumb)
    const details = body.querySelector<HTMLDetailsElement>('details.discErrors')
    if (details) details.open = errorsOpen
  }

  // 1. Connection

  const connectionSection = (m: Machine) => {
    const s = link(m)
    const brother = m instanceof Brother ? m : null
    let html: string
    if (!navigator.serial) {
      html = `<p class="warn">Connecting needs Web Serial: open this page in Chrome or Edge on a computer.</p>`
    } else if (m.connected) {
      html = `<div class="do"><span class="ok">✓ Connected</span><button data-act="disconnect" ${s.busy ? 'disabled' : ''}>Disconnect</button></div>
        ${brother?.guide.before ? `<p class="note">Machine on. ${esc(brother.guide.before.text)} ${brother.guide.before.keys ? keys(brother.guide.before.keys) : ''}</p>` : ''}`
    } else if (brother) {
      html = `<ol class="guide steps">
          <li class="current"><p>Turn the knitting machine <b>off</b>. Plug the cable into its floppy-drive socket, ${esc(brother.guide.socket)}: key to the notch, centered over the 8 pins.</p></li>
          <li class="current"><p>Plug the USB end into this computer and choose its port.</p>
            <div class="do"><button data-act="port" class="primary" ${s.busy ? 'disabled' : ''}>Choose port</button></div></li>
          <li class="todo"><p>Then turn the knitting machine <b>on</b>.</p></li>
        </ol>`
    } else {
      html = `<p>Plug the cable in, then choose its port.</p>
        <div class="do"><button data-act="port" class="primary" ${s.busy ? 'disabled' : ''}>Choose port</button></div>`
    }
    const trouble = brother
      ? `${discErrorsHtml()}<p class="note">Unplug the cable from the machine only with the machine off.</p>${
          m.connected && s.lastCommand
            ? `<p class="note trace">Last from the machine: <code>${esc(s.lastCommand)}</code></p>`
            : ''
        }`
      : ''
    return `<section class="pageSection">
      <h3>Connection</h3>
      ${html}
      ${s.error ? `<p class="error">${esc(s.error)}</p>` : ''}
      ${trouble}
    </section>`
  }

  // 2. Library: click to pick

  const librarySection = (m: Machine) => {
    const items = library.items
    const chosen = picked(m)
    const brother = m instanceof Brother ? m : null
    // room left in the memory for one more
    const free = brother ? freeBytes(brother.model) - usedBytes(chosen) : 0
    const rows = items.map((it) => {
      const at = chosen.findIndex((c) => c.id === it.id)
      const { width, height, colors } = it.state
      let state = ''
      let off = ''
      if (brother) {
        const p = machinePattern(it)
        const big = tooBig(brother, p)
        if (at >= 0) state = `<span class="badge number">${FIRST_NUMBER + at}</span>`
        else if (big) {
          off = `Too big for the memory (${big}): it can only be sent alone`
          state = `<button data-act="sendAlone" data-id="${esc(it.id)}" class="quiet" ${m.connected && !link(m).load ? '' : 'disabled title="Connect first"'}>Send alone</button>`
        } else if (chosen.length >= MAX_PATTERNS) off = `The memory holds ${MAX_PATTERNS} patterns`
        else if (bytesNeeded(p) > free)
          off = `Doesn't fit with the others: needs ${kb(bytesNeeded(p))}, ${kb(Math.max(0, free))} left`
      } else if (at === 0) state = `<span class="badge number">✓</span>`
      return `<li class="libRow${at >= 0 ? ' on' : ''}${off ? ' off' : ''}" data-pick="${esc(it.id)}" title="${esc(off || (at >= 0 ? 'Click to take it out' : 'Click to send it'))}">
        <canvas data-id="${esc(it.id)}" data-size="${ROW_PREVIEW}"></canvas>
        <span class="what"><b>${esc(it.name)}</b><span>${width} × ${height} · ${plural(colors, 'color')}${it.featured ? ' · featured' : ''}${it.id === o.current() ? ' · on the canvas' : ''}</span></span>
        ${state}</li>`
    })
    const hint = brother
      ? `Click the patterns to send: they get the numbers ${FIRST_NUMBER}, ${FIRST_NUMBER + 1}, … in the order you pick them.`
      : 'Click the pattern to send.'
    return `<section class="pageSection">
      <h3>Library</h3>
      <p class="note">${hint}</p>
      ${items.length ? `<ul class="libRows">${rows.join('')}</ul>` : `<p class="note">No patterns yet: draw one, or import a picture.</p>`}
    </section>`
  }

  // 3. To send

  const sendSection = (m: Machine) => {
    if (!(m instanceof Brother)) return plainSendSection(m)
    const chosen = picked(m)
    const s = link(m)
    const knit = knitIndex(m, chosen)
    const used = usedBytes(chosen)
    const size = freeBytes(m.model)
    const cards = chosen.map((it, i) => card(it, i, i === knit)).join('')
    const summary = chosen.length
      ? `<p class="note">${plural(chosen.length, 'pattern')} · ${kb(used)} of ${kb(size)} used</p>${progressBar(used, size)}`
      : `<p class="note">Nothing picked yet: click patterns in the library.</p>`
    return `<section class="pageSection">
      <h3>To send</h3>
      ${s.load ? '' : summary}
      ${loadBlock(m, chosen)}
      ${!s.load && cards ? `<ul class="memPatterns sendList">${cards}</ul>` : ''}
    </section>`
  }

  /** A pattern as it goes to the machine: its number, and whether it's the one selected to knit. */
  const card = (it: LibraryItem, i: number, knit: boolean) => {
    const { width, height, colors } = it.state
    return `<li class="memPattern" draggable="true" data-index="${i}" title="Drag to change the order">
      <canvas data-id="${esc(it.id)}" data-size="${CARD_PREVIEW}"></canvas>
      <div class="info">
        <h3><span class="num">${FIRST_NUMBER + i}</span> <span class="name">${esc(it.name)}</span> ${knit ? `<span class="badge knit" title="Selected on the machine when it loads">to knit</span>` : ''}</h3>
        <p>${width} stitches × ${height} rows · ${colors > 2 ? `${colors} colors, double bed (${height * colors} knitted rows)` : '2 colors, single bed'}</p>
        <p class="yarns">${it.state.threads
          .slice(0, colors)
          .map((t) => `<span class="swatch" style="background:${t}" title="${t}"></span>`)
          .join('')}</p>
        <div class="do">
          ${knit ? '' : `<button data-act="knit" data-id="${esc(it.id)}" title="Have it selected on the machine when it loads">Knit this one</button>`}
          <button data-act="unpick" data-id="${esc(it.id)}">Remove</button>
        </div>
      </div></li>`
  }

  /** Load: the button, then the keys on the machine and its progress, then knitting. */
  const loadBlock = (m: Brother, chosen: LibraryItem[]) => {
    const s = link(m)
    const g = m.guide
    const loadKeys = (n: number) => (g.load ? keys(g.load(n)) : esc(g.loadText!.replace('page 1', `page ${n}`)))
    const l = s.load
    if (!l) {
      return `<div class="do loadLine"><button data-act="load" class="primary" ${chosen.length && m.connected ? '' : 'disabled'}>Load into machine</button>
        <span class="note">${m.connected ? (chosen.length ? `sends ${plural(chosen.length, 'pattern')}` : 'pick patterns first') : 'connect first'}</span>
        ${chosen.length ? `<button data-act="download" class="quiet left">Download .dat</button>` : ''}</div>
        ${g.loadNote ? `<p class="note">${esc(g.loadNote)}</p>` : ''}`
    }
    const first = l.loaded.includes(1)
    const all = l.loaded.length >= l.tracks
    const kg = g.knit?.(l.knit.colors)
    const list = (items: string[]) => `<ol class="knitSteps">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`
    const what = l.knit.number === null ? esc(l.knit.name) : `Pattern ${l.knit.number} (${esc(l.knit.name)})`
    const knitStep = kg
      ? `<p>${what} is set up on selector 2, centered on the needle bed, from row 1. <b>${esc(kg.title)}</b>:</p>
         ${list(kg.steps)}
         ${kg.notes.map((x) => `<p class="note">${esc(x)}</p>`).join('')}
         ${l.alone ? '' : `<p class="note">To knit another of them, pick its number on the machine as usual, or choose it here and load again.</p>`}`
      : `<p>${esc(g.select?.text ?? 'Knit as usual.')} ${g.select?.keys ? keys(g.select.keys) : ''}</p>${
          l.knit.colors > 2 && g.doubleLength ? `<p class="note">${esc(g.doubleLength)}</p>` : ''
        }`
    const steps: { done: boolean; html: string }[] = [
      {
        done: true,
        html: `<p>${l.alone ? `${esc(l.knit.name)} alone is ready: ${plural(l.tracks, 'track')}, checked.` : 'Ready to load, checked.'}</p>`,
      },
      {
        done: s.talking || first,
        html: `${kg ? `<p class="before">Before, at the machine: ${kg.before.map(esc).join(' ')}</p>` : ''}<p>On the machine, type ${loadKeys(1)}</p>${g.loadNote && !l.alone ? `<p class="note">${esc(g.loadNote)}</p>` : ''}${
          !s.talking && !first && s.quiet
            ? `<p class="warn">Nothing from the machine yet. Check that it is on, the cable is in all the way, and type the command again.</p>`
            : ''
        }`,
      },
      {
        done: first,
        html: `<p>Wait while it loads (${esc(g.loadTime)}): it beeps, READY lights and the display shows 1.</p>${
          l.total && l.track === 1 && !first
            ? `${progressBar(l.sent, l.total)}<span class="ok">${l.sent} of ${l.total} sectors</span>`
            : ''
        }${first ? `<span class="ok">Loaded</span>` : ''}`,
      },
      { done: false, html: `${knitStep}${l.tracks > 1 ? nextTracks(l, loadKeys) : ''}` },
    ]
    const current = steps.findIndex((st) => !st.done)
    return `<div class="task"><ol class="guide">${steps
      .map((st, i) => `<li class="${st.done ? 'done' : i === current ? 'current' : 'todo'}">${st.html}</li>`)
      .join('')}</ol>
      <div class="do"><button data-act="stopLoad">${all ? 'Close' : 'Cancel'}</button></div></div>`
  }

  const nextTracks = (l: Served, loadKeys: (n: number) => string) => {
    const rows = []
    for (let t = 2; t <= l.tracks; t++) {
      const state = l.loaded.includes(t)
        ? `<span class="ok">loaded</span>`
        : l.track === t && l.total
          ? `<span class="ok">${l.sent} of ${l.total}</span>`
          : ''
      rows.push(`<li>Track ${t}: ${loadKeys(t)} ${state}</li>`)
    }
    return `<p class="note">This pattern has ${l.tracks} tracks; track 1 is its bottom. When the machine beeps near the end of a track, knit the next-to-last row, stop, and load the next track before knitting the last row. Keep this computer awake.</p>
      <ul class="tracks">${rows.join('')}</ul>`
  }

  // a machine with no memory (the Passap E6000): the one pattern picked
  const plainSendSection = (m: Machine) => {
    const s = link(m)
    const it = picked(m)[0]
    return `<section class="pageSection">
      <h3>To send</h3>
      ${
        it
          ? `<ul class="memPatterns"><li class="memPattern"><canvas data-id="${esc(it.id)}" data-size="${CARD_PREVIEW}"></canvas>
              <div class="info"><h3>${esc(it.name)}</h3><p>${it.state.width} × ${it.state.height}, ${plural(it.state.colors, 'color')}.</p></div></li></ul>`
          : `<p class="note">Nothing picked yet: click a pattern in the library.</p>`
      }
      <div class="do"><button data-act="sendPlain" class="${m.connected ? 'primary' : ''}" ${it && m.connected && !s.busy ? '' : 'disabled'}>Send pattern</button>
      ${m.connected ? '' : '<span class="note">connect first</span>'}</div>
    </section>`
  }

  /** A pattern's thumbnail: one pixel per stitch, shown with its stitch ratio, fitted in `data-size`. */
  const drawThumb = (c: HTMLCanvasElement) => {
    const it = library.get(c.dataset.id!)
    if (!it) return
    const { width, height, aspect, cells, threads } = it.state
    c.width = width
    c.height = height
    const ctx = c.getContext('2d')!
    const img = ctx.createImageData(width, height)
    toRgba(cells, threads, img.data)
    ctx.putImageData(img, 0, 0)
    const max = Number(c.dataset.size)
    const tall = height * aspect
    const w = Math.min(max, (max * width) / tall)
    c.style.width = `${w}px`
    c.style.height = `${(w * tall) / width}px`
  }

  // ---- actions ----

  const download = (name: string, data: BlobPart) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }))
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  /** The memory the picked patterns make. */
  const memory = (b: Brother) => {
    const chosen = picked(b)
    const knit = knitIndex(b, chosen)
    return { chosen, knit, track: memoryOf(b.model, chosen.map(machinePattern), knit) }
  }

  /** Pick a pattern to send, or take it out; one that doesn't fit isn't picked. */
  const togglePick = (m: Machine, id: string) => {
    const chosen = picked(m)
    const ids = chosen.map((i) => i.id)
    const at = ids.indexOf(id)
    if (at >= 0) ids.splice(at, 1)
    else if (m instanceof Brother) {
      const it = library.get(id)
      if (!it) return
      const p = machinePattern(it)
      if (tooBig(m, p) || ids.length >= MAX_PATTERNS || bytesNeeded(p) > freeBytes(m.model) - usedBytes(chosen)) return
      ids.push(id)
    } else ids.splice(0, ids.length, id)
    setPicked(m, ids)
  }

  const act = async (what: string, btn: HTMLElement) => {
    const m = machine!
    const s = link(m)
    const b = m instanceof Brother ? m : null
    const id = btn.dataset.id ?? ''
    s.error = null
    try {
      switch (what) {
        case 'port':
          s.busy = true
          render()
          await o.connect(m)
          break
        case 'disconnect':
          s.busy = true
          render()
          await m.disconnect()
          break
        case 'sendPlain': {
          const it = picked(m)[0]
          if (!it) break
          s.busy = true
          render()
          await m.send(knitPattern(it))
          break
        }
        case 'load': {
          // the canvas's latest strokes go in first
          o.flush()
          const { chosen, knit, track } = memory(b!)
          const it = chosen[knit]
          serving = { alone: false, knit: { number: FIRST_NUMBER + knit, name: it.name, colors: it.state.colors } }
          b!.loadMemory(track.data)
          break
        }
        case 'sendAlone': {
          o.flush()
          const it = library.get(id)
          if (!it) break
          serving = { alone: true, knit: { number: null, name: it.name, colors: it.state.colors } }
          await b!.send(knitPattern(it))
          break
        }
        case 'download': {
          const { track } = memory(b!)
          download(`${b!.model.toLowerCase()}-memory-${fileStamp(new Date().toISOString())}.dat`, track.data)
          break
        }
        case 'stopLoad':
          s.load = null
          break
        case 'knit':
          localStorage.setItem(knitKey(m), id)
          break
        case 'unpick':
          togglePick(m, id)
          break
      }
    } catch (e) {
      serving = null
      if (!(e instanceof DOMException && e.name === 'NotFoundError'))
        s.error = e instanceof Error ? e.message : String(e)
    } finally {
      s.busy = false
      o.changed()
      refresh()
    }
  }

  body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement
    const btn = t.closest<HTMLButtonElement>('button[data-act]')
    if (btn) {
      if (!btn.disabled) act(btn.dataset.act!, btn)
      return
    }
    const row = t.closest<HTMLElement>('[data-pick]')
    if (row && machine && !link(machine).load) {
      togglePick(machine, row.dataset.pick!)
      render()
    }
  })

  // the picked patterns' order: drag a card, the others slide to make room (as the yarns do)
  /** The card being dragged (its index), and the cards' order while dragging (indexes as shown). */
  let dragFrom: number | null = null
  let order: number[] = []
  const cardOf = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('.sendList [data-index]')
  const cards = () => [...body.querySelectorAll<HTMLElement>('.sendList [data-index]')]
  /** The cards in `order`, each numbered by where it would be, sliding there from where it was. */
  const showOrder = () => {
    const all = cards()
    const before = all.map((c) => c.getBoundingClientRect())
    for (const c of all) {
      const at = order.indexOf(Number(c.dataset.index))
      c.style.order = `${at}`
      c.querySelector('.num')!.textContent = `${FIRST_NUMBER + at}`
    }
    all.forEach((c, i) => {
      const after = c.getBoundingClientRect()
      const dx = before[i].left - after.left
      const dy = before[i].top - after.top
      if (dx || dy)
        c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], {
          duration: SLIDE_MS,
          easing: 'ease-out',
        })
    })
  }
  body.addEventListener('dragstart', (e) => {
    const c = cardOf(e)
    if (!c) return
    dragFrom = Number(c.dataset.index)
    order = cards().map((_, i) => i)
    e.dataTransfer!.effectAllowed = 'move'
    e.dataTransfer!.setData('text/plain', String(dragFrom))
    // after the drag image is taken from it
    requestAnimationFrame(() => c.classList.add('dragSource'))
  })
  body.addEventListener('dragover', (e) => {
    if (dragFrom === null || !(e.target as HTMLElement).closest('.sendList')) return
    e.preventDefault()
    e.dataTransfer!.dropEffect = 'move'
    const target = cardOf(e)
    // a card still sliding past the pointer is not where it goes
    if (!target || target.getAnimations().length) return
    const over = Number(target.dataset.index)
    if (over === dragFrom) return
    // the dragged card takes the place of the one under the pointer, which makes room
    const at = order.indexOf(over)
    order = order.filter((i) => i !== dragFrom)
    order.splice(at, 0, dragFrom)
    showOrder()
  })
  body.addEventListener('drop', (e) => {
    if (dragFrom === null || !machine || !(e.target as HTMLElement).closest('.sendList')) return
    e.preventDefault()
    const ids = picked(machine).map((i) => i.id)
    setPicked(
      machine,
      order.map((i) => ids[i]),
    )
  })
  body.addEventListener('dragend', () => {
    if (dragFrom === null) return
    dragFrom = null
    render()
  })

  // toggle doesn't bubble: listen on the way down
  body.addEventListener(
    'toggle',
    (e) => {
      if ((e.target as HTMLElement).matches('details.discErrors')) errorsOpen = (e.target as HTMLDetailsElement).open
    },
    true,
  )
  closeBtn.addEventListener('click', () => close())

  const open = (m: Machine) => {
    machine = m
    o.modal.hidden = false
    render()
  }

  /** Closing does not stop a load: the machine may already be at it. */
  const close = () => {
    if (o.modal.hidden) return
    o.modal.hidden = true
    machine = null
    o.closed?.()
  }

  /** A machine's message (progress, what to do next, an error), in the bar until the next one. */
  const message = (text: string, level: StatusLevel = 'info') => {
    messageEl.textContent = text
    messageEl.className = `machineMsg ${level}`
    messageEl.title = text
  }

  return {
    open,
    close,
    refresh,
    message,
    get isOpen() {
      return !o.modal.hidden
    },
  }
}
