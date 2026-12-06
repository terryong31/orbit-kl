/** Text fields and menus keep their keys; sliders do not, so the map keys keep working after a drag */
export function isTyping(el: { tagName?: string; type?: string; isContentEditable?: boolean } | null | undefined) {
  if (!el || !el.tagName) return false
  if (/^(SELECT|TEXTAREA)$/.test(el.tagName)) return true
  if (el.tagName === 'INPUT' && el.type !== 'range') return true
  return !!el.isContentEditable
}

/**
 * Map shortcuts act only while the operator is on the map: the pointer is over it or focus is inside it.
 * Elsewhere on the results page the same keys belong to the page.
 */
export function mapKeysActive(opts: {
  pointerInside: boolean
  focusInside: boolean
  target: { tagName?: string; type?: string; isContentEditable?: boolean } | null
  ctrl?: boolean
  meta?: boolean
}) {
  if (opts.ctrl || opts.meta) return false
  if (isTyping(opts.target)) return false
  return opts.pointerInside || opts.focusInside
}
