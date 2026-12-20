// A pattern's name, edited in place: it reads as text, a click edits it (all of it selected), and
// leaving it (or Enter) keeps the change; Escape takes it back. An empty name isn't kept.
export interface NameFieldOptions {
  /** The name shown. */
  get(): string
  /** Keep a new name (trimmed, not empty, different). */
  set(name: string): void
  /** Whether it can be renamed now. */
  editable(): boolean
  /** Shown when there's no name. */
  placeholder?: string
}

export function nameField(el: HTMLInputElement, o: NameFieldOptions) {
  el.spellcheck = false
  el.autocomplete = 'off'
  if (o.placeholder) el.placeholder = o.placeholder

  /** As wide as its text (the font is monospaced). */
  const fit = () => {
    el.size = Math.max(4, (el.value || el.placeholder).length + 1)
  }

  const refresh = () => {
    if (document.activeElement !== el) el.value = o.get()
    el.readOnly = !o.editable()
    fit()
  }

  const commit = () => {
    const name = el.value.trim()
    if (name && name !== o.get()) o.set(name)
    refresh()
  }

  el.addEventListener('focus', () => {
    if (!el.readOnly) el.select()
  })
  el.addEventListener('input', fit)
  el.addEventListener('blur', commit)
  el.addEventListener('keydown', (e) => {
    // the page's shortcuts don't see what's typed here
    e.stopPropagation()
    if (e.key === 'Enter') el.blur()
    if (e.key === 'Escape') {
      el.value = o.get()
      el.blur()
    }
  })
  refresh()
  return { refresh }
}
