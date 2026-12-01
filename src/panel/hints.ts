import {
  assignHintCodes,
  computeHintPrefixes,
  resolveHintCodes,
  type HintBadgeState,
  type HintCandidate,
  type HintResolution,
  type HintSpot,
} from "../ui/hint-codes.js"
import { cue } from "./sound.js"

export {
  assignHintCodes,
  computeHintPrefixes,
  resolveHintCodes,
  type HintBadgeState,
  type HintCandidate,
  type HintResolution,
  type HintSpot,
}

export interface HintTarget extends HintCandidate {
  readonly el: HTMLElement
  readonly labelEl?: HTMLElement
  activate(): void
}

export interface HintController {
  readonly isActive: boolean
  /** Hint mode inside this panel alone: its own codes, and it hears the keys (`handleKey`). */
  start(targets: HintTarget[]): void
  /** Draws badges with codes the page's coordinator chose; it hears the keys and calls `narrow`. */
  show(targets: readonly HintSpot[], codes: readonly string[]): void
  narrow(query: string): void
  stop(): void
  handleKey(event: KeyboardEvent): boolean
}

export function createHintController(
  doc: Document,
  root: HTMLElement,
  wakeGpu: () => void,
): HintController {
  const layer = doc.createElement("div")
  layer.className = "knobs-hint-layer"
  layer.setAttribute("aria-hidden", "true")

  let active = false
  /** Started by `start`: this controller hears the keys and activates the match itself. */
  let local = false
  let query = ""
  let spots: readonly HintSpot[] = []
  let targets: HintTarget[] = []
  let codes: readonly string[] = []
  let badgeNodes: {
    tag: HTMLElement
    typedSpan: HTMLElement
    restSpan: HTMLElement
  }[] = []

  function stop() {
    if (!active) return
    active = false
    local = false
    query = ""
    root.classList.remove("knobs-hinting")
    for (const t of spots) t.el.classList.remove("knobs-hint-match", "knobs-hint-miss")
    spots = []
    targets = []
    codes = []
    badgeNodes = []
    layer.replaceChildren()
    layer.remove()
    wakeGpu()
  }

  function paint() {
    if (!active) return
    const resolution = resolveHintCodes(codes, query)
    if (local && resolution.uniqueMatchIndex >= 0) {
      const hit = targets[resolution.uniqueMatchIndex]!
      stop()
      hit.activate()
      return
    }
    for (let i = 0; i < spots.length; i++) {
      const t = spots[i]!
      const b = resolution.badges[i]!
      const node = badgeNodes[i]
      t.el.classList.toggle("knobs-hint-match", b.match)
      t.el.classList.toggle("knobs-hint-miss", !b.match)
      if (!node) continue
      node.tag.hidden = !b.match
      if (b.match) {
        node.typedSpan.textContent = b.typed
        node.restSpan.textContent = b.rest
      }
    }
    wakeGpu()
  }

  function show(nextSpots: readonly HintSpot[], nextCodes: readonly string[]) {
    stop()
    if (nextSpots.length === 0) return
    active = true
    query = ""
    spots = nextSpots
    codes = nextCodes
    root.classList.add("knobs-hinting")
    if (!layer.isConnected) root.append(layer)
    cue(root, "hint")

    const rootRect = root.getBoundingClientRect()
    badgeNodes = spots.map((t) => {
      const tag = doc.createElement("kbd")
      tag.className = "knobs-hint"
      const typedSpan = doc.createElement("span")
      typedSpan.className = "knobs-hint-typed"
      const restSpan = doc.createElement("span")
      restSpan.className = "knobs-hint-rest"
      tag.append(typedSpan, restSpan)

      const rect = t.el.getBoundingClientRect()
      if (t.labelEl) {
        const lRect = t.labelEl.getBoundingClientRect()
        const left = lRect.right - rootRect.left - root.clientLeft + root.scrollLeft + 6
        const top = lRect.top - rootRect.top - root.clientTop + root.scrollTop + lRect.height * 0.5
        tag.style.left = `${Math.round(left)}px`
        tag.style.top = `${Math.round(top)}px`
      } else {
        const left = rect.left - rootRect.left - root.clientLeft + root.scrollLeft + 1
        const top = rect.top - rootRect.top - root.clientTop + root.scrollTop + 1
        tag.style.left = `${Math.round(left)}px`
        tag.style.top = `${Math.round(top)}px`
      }
      layer.append(tag)
      return { tag, typedSpan, restSpan }
    })
    paint()
  }

  function start(nextTargets: HintTarget[]) {
    show(nextTargets, assignHintCodes(nextTargets))
    if (!active) return
    local = true
    targets = nextTargets
  }

  function narrow(next: string) {
    if (next.length > query.length) cue(root, "type")
    query = next
    paint()
  }

  function handleKey(event: KeyboardEvent): boolean {
    if (!active || !local) return false
    event.preventDefault()
    event.stopPropagation()
    if (event.key === "Escape") {
      stop()
    } else if (event.key === "Backspace") {
      query = query.slice(0, -1)
      paint()
    } else if (event.key === "Enter") {
      const resolution = resolveHintCodes(codes, query)
      const first = targets[resolution.matchIndices[0] ?? -1]
      stop()
      first?.activate()
    } else if (/^[a-zA-Z]$/.test(event.key)) {
      cue(root, "type")
      query += event.key.toLowerCase()
      paint()
    }
    return true
  }

  return {
    get isActive() {
      return active
    },
    start,
    show,
    narrow,
    stop,
    handleKey,
  }
}
