// The stitch panel (a button and what it opens), for any bar: the presets (hovering one shows
// every knitted view in it for a moment, clicking keeps it) and a slider for each part of the
// stitch (moved, the setting is your own: Custom). With the keys: up and down go over the rows (the presets,
// then the sliders), left and right change the one lit (a slider: Shift, by its smallest step). The same setting wherever it is (knit-render.ts).
import {
  applyPreset,
  hasCustom,
  onStitchChange,
  PARAM_INFO,
  PRESETS,
  type StitchChoice,
  type StitchParams,
  setStitchParam,
  stitchChoice,
  stitchParams,
} from './knit-render.ts'
import { rowKeys } from './menu-keys.ts'
import { MAX_ASPECT, MIN_ASPECT } from './pattern.ts'

const CHOICES: StitchChoice[] = [...(Object.keys(PRESETS) as StitchChoice[]), 'custom']
const labelOf = (c: StitchChoice) => (c === 'custom' ? 'Custom' : PRESETS[c].label)
const hintOf = (c: StitchChoice) => (c === 'custom' ? 'Your own: the sliders as you left them' : PRESETS[c].hint)
const PARAMS = Object.keys(PARAM_INFO) as (keyof StitchParams)[]

/** A slider's value as shown: two decimals, as plain as it can be. */
const shown = (v: number) => `${Math.round(v * 100) / 100}`

/** How many stitches, for a view where that is picked too (Play): a row over the presets, only that view's. */
export interface StitchSizes {
  /** The ones there are now. */
  items(): { id: string; name: string; hint: string }[]
  /** The size in stitches, as text. */
  facts(id: string): string
  kept(): string
  /** Show it for a moment, keeping nothing. */
  preview(id: string): void
  keep(id: string): void
}

/** The stitch ratio of what the view shows: a slider over the presets. */
export interface StitchRatio {
  get(): number
  set(a: number): void
  /** Why it can't be changed now; null if it can. */
  fixed?(): string | null
  /** The panel opens: what changes until the next time is one change. */
  opening?(): void
}

export function mountStitchMenu(
  anchor: HTMLElement,
  { sizes, ratio }: { sizes?: StitchSizes; ratio?: StitchRatio } = {},
) {
  anchor.classList.add('anchor', 'stitchPick')
  const title = sizes
    ? 'How many stitches, and how they look'
    : ratio
      ? 'The stitch ratio, and how the stitches look'
      : 'How the stitches look, everywhere'
  anchor.innerHTML = `<button class="act" title="${title} (S)"><i class="las la-mitten"></i> <span class="label">Stitch</span> <i class="las la-angle-down caret"></i></button>
<div class="stitchPane" hidden>
  ${sizes ? '<div class="sizes"><div class="head"><span>Size</span><span class="facts"></span></div><div class="choices4"></div></div>' : ''}
  ${ratio ? `<ul class="params ratio"><li><span class="name">Ratio</span><input type="range" data-ratio min="${MIN_ASPECT}" max="${MAX_ASPECT}" step="0.01" /><span class="value"></span></li></ul>` : ''}
  <div class="presets">${CHOICES.map((c) => `<button data-choice="${c}" title="${hintOf(c)}">${labelOf(c)}</button>`).join('')}</div>
  <ul class="params">${PARAMS.map((n) => {
    const k = PARAM_INFO[n]
    return `<li title="${k.hint}"><span class="name">${k.label}</span><input type="range" data-param="${n}" min="${k.min}" max="${k.max}" step="${k.step}" /><span class="value" data-value="${n}"></span></li>`
  }).join('')}</ul>
</div>`
  const button = anchor.querySelector<HTMLButtonElement>(':scope > button')!
  const pane = anchor.querySelector<HTMLElement>('.stitchPane')!
  const presets = pane.querySelector<HTMLElement>('.presets')!
  /** What the up and down keys go over. */
  const rows = [...pane.querySelectorAll<HTMLElement>('.sizes, .presets, .params li')]
  const presetsRow = rows.indexOf(presets)

  const sizeRow = pane.querySelector<HTMLElement>('.sizes .choices4')
  /** The size under the pointer, if it isn't the one kept. */
  let sizeSeen: string | null = null
  /** The size shown, kept or only looked at. */
  const showSizeFacts = () => {
    if (sizes) pane.querySelector('.sizes .facts')!.textContent = sizes.facts(sizeSeen ?? sizes.kept())
  }
  const showSizes = () => {
    if (!sizes || !sizeRow || pane.hidden) return
    const kept = sizes.kept()
    sizeRow.innerHTML = sizes
      .items()
      .map(
        (s) =>
          `<button data-size="${s.id}" title="${s.hint}"${s.id === kept ? ' class="selected"' : ''}>${s.name}</button>`,
      )
      .join('')
    showSizeFacts()
  }
  const keepSize = (id: string) => {
    sizeSeen = null
    sizes?.keep(id)
    showSizes()
    showRatio()
  }
  const endSizePreview = () => {
    if (!sizes || sizeSeen === null) return
    sizeSeen = null
    sizes.preview(sizes.kept())
    showSizeFacts()
    showRatio()
  }

  const ratioRow = pane.querySelector<HTMLElement>('.ratio li')
  const ratioRange = pane.querySelector<HTMLInputElement>('[data-ratio]')
  function showRatio() {
    if (!ratio || !ratioRow || !ratioRange) return
    ratioRange.value = `${ratio.get()}`
    ratioRow.querySelector('.value')!.textContent = shown(ratio.get())
    const why = ratio.fixed?.() ?? null
    ratioRange.disabled = why !== null
    ratioRow.title = why ?? "Only this one's: stitch height / width, from the yarn and the gauge"
  }
  const setRatio = (a: number) => {
    const next = Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, Math.round(a * 100) / 100))
    if (ratio && next !== ratio.get() && !ratio.fixed?.()) ratio.set(next)
    showRatio()
    showSizeFacts()
  }

  /** The setting kept on the presets; the sliders show what's drawn. */
  const show = () => {
    const choice = stitchChoice()
    const params = stitchParams()
    for (const b of presets.querySelectorAll<HTMLButtonElement>('[data-choice]')) {
      b.classList.toggle('selected', b.dataset.choice === choice)
      // Custom: once a slider was moved
      if (b.dataset.choice === 'custom') b.disabled = !hasCustom()
    }
    for (const input of pane.querySelectorAll<HTMLInputElement>('[data-param]')) {
      const n = input.dataset.param as keyof StitchParams
      input.value = `${params[n]}`
      pane.querySelector(`[data-value="${n}"]`)!.textContent = shown(params[n])
    }
  }

  /** The lit row's next value to one side. */
  const change = (row: number, by: 1 | -1, fine: boolean) => {
    if (ratio && rows[row] === ratioRow) {
      setRatio(ratio.get() + by * (fine ? 0.01 : 0.05))
      return
    }
    if (sizes && row < presetsRow) {
      const ids = sizes.items().map((s) => s.id)
      const next = ids[ids.indexOf(sizes.kept()) + by]
      if (next) keepSize(next)
      return
    }
    if (row === presetsRow) {
      const choices = CHOICES.filter((c) => c !== 'custom' || hasCustom())
      const next = choices.indexOf(stitchChoice()) + by
      if (choices[next]) applyPreset(choices[next])
      return
    }
    const n = PARAMS[row - presetsRow - 1]
    const { min, max, step } = PARAM_INFO[n]
    const by20 = Math.max(step, Math.round((max - min) / 20 / step) * step)
    const v = Math.min(max, Math.max(min, stitchParams()[n] + by * (fine ? step : by20)))
    // on the slider's steps, without the additions' rounding
    setStitchParam(n, Number(v.toFixed(4)))
  }

  const light = rowKeys(pane, rows, change, () => toggle(false))

  const toggle = (open = pane.hidden) => {
    pane.hidden = !open
    if (open) {
      ratio?.opening?.()
      showRatio()
      showSizes()
    } else endSizePreview()
    button.classList.toggle('open', open)
    light(-1)
    // a preset only hovered: back to the one kept
    if (!open) applyPreset(stitchChoice(), false)
  }
  button.addEventListener('click', (e) => {
    e.stopPropagation()
    toggle()
    // opened by its key: the arrows start at the presets
    if (!pane.hidden && !e.detail) light(presetsRow)
  })
  // inside the pane, a click doesn't close it
  pane.addEventListener('click', (e) => e.stopPropagation())
  const choiceAt = (e: Event) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-choice]')
    return b && !b.disabled ? (b.dataset.choice as StitchChoice) : null
  }
  presets.addEventListener('mouseover', (e) => {
    const c = choiceAt(e)
    if (c) applyPreset(c, false)
  })
  presets.addEventListener('mouseleave', () => applyPreset(stitchChoice(), false))
  presets.addEventListener('click', (e) => {
    const c = choiceAt(e)
    if (c) applyPreset(c)
  })
  const sizeAt = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('[data-size]')?.dataset.size
  sizeRow?.addEventListener('mouseover', (e) => {
    const id = sizeAt(e)
    if (!id || id === sizeSeen) return
    sizeSeen = id
    sizes?.preview(id)
    showSizeFacts()
    showRatio()
  })
  sizeRow?.addEventListener('mouseleave', endSizePreview)
  sizeRow?.addEventListener('click', (e) => {
    const id = sizeAt(e)
    if (id) keepSize(id)
  })
  pane.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement
    if (input === ratioRange) setRatio(Number(input.value))
    if (input.dataset.param) setStitchParam(input.dataset.param as keyof StitchParams, Number(input.value))
  })
  // a click elsewhere or Escape closes it (and only it: the view under it stays)
  document.addEventListener('click', () => {
    if (!pane.hidden) toggle(false)
  })
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || pane.hidden || !pane.getClientRects().length) return
    e.stopImmediatePropagation()
    toggle(false)
  })
  onStitchChange(show)
  show()

  return {
    /** The sizes there are, or the ratio, changed. */
    refresh: () => {
      showRatio()
      showSizes()
    },
    close: () => {
      if (!pane.hidden) toggle(false)
    },
  }
}
