/** Creates an HTML element with optional class name and text content. */
export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const n = doc.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

/** Document-bound `el(tag, cls, text)` shorthand for DOM builders. */
export const elIn =
  (doc: Document) =>
  <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] =>
    el(doc, tag, cls, text)
