import { equal, type Schema, type Values } from "./schema.js"
import type { Base } from "./presets.js"
import type { ChangeMeta, HostHistory } from "./store-types.js"

export interface HistoryEntry<V> {
  readonly values: V
  readonly base: Base
}

const HISTORY_LIMIT = 100

export interface HistoryController<S extends Schema> {
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly comparing: Values<S> | null
  record(entry: HistoryEntry<Values<S>>, coalesce?: boolean): void
  clear(): void
  undo(): void
  redo(): void
  compare(hold: boolean): void
  release(): void
  ensureHostSubscription(): void
  clearHostSubscription(): void
}

export function createHistoryController<S extends Schema>(deps: {
  readonly hostHistory?: HostHistory
  readonly enabled: () => boolean
  readonly loadCurrent: () => Values<S>
  readonly getCommitted: () => Values<S>
  readonly activeBase: () => Base
  readonly applyStep: (to: HistoryEntry<Values<S>>, source: "undo" | "redo") => void
  readonly changes: (from: Values<S>, to: Values<S>) => Partial<Values<S>>
  readonly onChange?: (patch: Partial<Values<S>>, values: Values<S>, meta: ChangeMeta) => void
  readonly notify: () => void
}): HistoryController<S> {
  const { hostHistory } = deps
  const past: HistoryEntry<Values<S>>[] = []
  const future: HistoryEntry<Values<S>>[] = []
  let comparing: Values<S> | null = null
  let unsubscribeHistory: (() => void) | undefined

  function release() {
    if (!comparing) return
    const shown = comparing
    comparing = null
    const committed = deps.getCommitted()
    deps.onChange?.(deps.changes(shown, committed), committed, { source: "compare" })
    deps.notify()
  }

  function step(
    to: HistoryEntry<Values<S>>,
    source: "undo" | "redo",
    into: HistoryEntry<Values<S>>[],
  ) {
    const before = deps.loadCurrent()
    into.push({ values: before, base: deps.activeBase() })
    deps.applyStep(to, source)
  }

  return {
    get canUndo() {
      return hostHistory ? hostHistory.canUndo() : past.length > 0
    },
    get canRedo() {
      return hostHistory ? hostHistory.canRedo() : future.length > 0
    },
    get comparing() {
      return comparing
    },
    record(entry, coalesce) {
      if (!coalesce || past.length === 0) {
        past.push(entry)
        if (past.length > HISTORY_LIMIT) past.shift()
      }
      future.length = 0
    },
    clear() {
      past.length = 0
      future.length = 0
    },
    undo() {
      release()
      if (hostHistory) return hostHistory.undo()
      const previous = past.pop()
      if (!previous) return
      step(previous, "undo", future)
    },
    redo() {
      release()
      if (hostHistory) return hostHistory.redo()
      const next = future.pop()
      if (!next) return
      step(next, "redo", past)
    },
    compare(hold) {
      if (!deps.enabled()) return
      if (!hold) return release()
      const before = past.at(-1)?.values
      const now = deps.loadCurrent()
      if (comparing || !before || equal(before, now)) return
      comparing = before
      deps.onChange?.(deps.changes(now, before), before, { source: "compare" })
      deps.notify()
    },
    release,
    ensureHostSubscription() {
      if (hostHistory?.subscribe && !unsubscribeHistory) {
        unsubscribeHistory = hostHistory.subscribe(deps.notify)
      }
    },
    clearHostSubscription() {
      unsubscribeHistory?.()
      unsubscribeHistory = undefined
    },
  }
}
