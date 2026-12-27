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

const CHOICES: StitchChoice[] = [...(Object.keys(PRESETS) as StitchChoice[]), 'custom']
const labelOf = (c: StitchChoice) => (c === 'custom' ? 'Custom' : PRESETS[c].label)
const hintOf = (c: StitchChoice) => (c === 'custom' ? 'Your own: the sliders as you left them' : PRESETS[c].hint)
const PARAMS = Object.keys(PARAM_INFO) as (keyof StitchParams)[]

/** A slider's value as shown: two decimals, as plain as it can be. */
const shown = (v: number) => `${Math.round(v * 100) / 100}`

export function mountStitchMenu(anchor: HTMLElement) {
  anchor.classList.add('anchor', 'stitchPick')
  anchor.innerHTML = `<button class="act" title="How the stitches look, everywhere (S)"><i class="las la-mitten"></i> <span class="label">Stitch</span> <i class="las la-angle-down caret"></i></button>
<div class="stitchPane" hidden>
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
  const rows = [presets, ...pane.querySelectorAll<HTMLElement>('.params li')]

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

  const light = (row: number) => rows.forEach((r, i) => r.classList.toggle('active', i === row))
  /** The lit row's next value to one side. */
  const change = (row: number, by: 1 | -1, fine: boolean) => {
    if (row === 0) {
      const choices = CHOICES.filter((c) => c !== 'custom' || hasCustom())
      const next = choices.indexOf(stitchChoice()) + by
      if (choices[next]) applyPreset(choices[next])
      return
    }
    const n = PARAMS[row - 1]
    const { min, max, step } = PARAM_INFO[n]
    const by20 = Math.max(step, Math.round((max - min) / 20 / step) * step)
    const v = Math.min(max, Math.max(min, stitchParams()[n] + by * (fine ? step : by20)))
    // on the slider's steps, without the additions' rounding
    setStitchParam(n, Number(v.toFixed(4)))
  }

  const toggle = (open = pane.hidden) => {
    pane.hidden = !open
    button.classList.toggle('open', open)
    light(-1)
    // a preset only hovered: back to the one kept
    if (!open) applyPreset(stitchChoice(), false)
  }
  button.addEventListener('click', (e) => {
    e.stopPropagation()
    toggle()
    // opened by its key: the arrows start at the presets
    if (!pane.hidden && !e.detail) light(0)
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
  pane.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement
    // the keys go on from the slider dragged
    light(rows.indexOf(input.closest('li')!))
    if (input.dataset.param) setStitchParam(input.dataset.param as keyof StitchParams, Number(input.value))
  })
  // caught first: the view under it has its own arrows and Enter
  window.addEventListener(
    'keydown',
    (e) => {
      if (pane.hidden || !pane.getClientRects().length || e.ctrlKey || e.metaKey || e.altKey) return
      const vertical = { ArrowUp: -1, ArrowDown: 1 }[e.key]
      const sideways = ({ ArrowLeft: -1, ArrowRight: 1 } as const)[e.key as 'ArrowLeft' | 'ArrowRight']
      if (!vertical && !sideways && e.key !== 'Enter') return
      e.preventDefault()
      e.stopImmediatePropagation()
      const at = rows.findIndex((r) => r.classList.contains('active'))
      if (e.key === 'Enter') toggle(false)
      else if (vertical) light(at < 0 ? 0 : (at + vertical + rows.length) % rows.length)
      else {
        light(Math.max(0, at))
        change(Math.max(0, at), sideways, e.shiftKey)
      }
    },
    true,
  )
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
}
