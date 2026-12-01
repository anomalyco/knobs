import { normalizeCombo } from "./keys.js"
import { NO_BASE, type Base } from "./presets.js"
import { normalize, same, type Schema, type Values } from "./schema.js"
import type { StoragePort } from "./storage.js"
import type { GestureEvent } from "./store-types.js"

export interface StatePersistence<S extends Schema> {
  readonly locks: Set<string>
  readonly bindings: Map<string, string>
  readonly error: string | null
  current: Values<S>
  base: Base
  load(): Values<S>
  persist(): void
  setError(message: string): void
}

export function createStatePersistence<S extends Schema>(deps: {
  readonly stateKey: string
  readonly getSchema: () => S
  readonly initialLocked: Values<S>
  readonly valueStorage: () => StoragePort | null
  readonly bindable: (id: string) => boolean
  readonly readBase: (raw: unknown) => Base
}): StatePersistence<S> {
  let current = deps.initialLocked
  let base: Base = NO_BASE
  let read = false
  let error: string | null = null
  const locks = new Set<string>()
  const bindings = new Map<string, string>()

  return {
    locks,
    bindings,
    get error() {
      return error
    },
    get current() {
      return current
    },
    set current(next: Values<S>) {
      current = next
    },
    get base() {
      return base
    },
    set base(next: Base) {
      base = next
    },
    load() {
      if (!read) {
        read = true
        try {
          const schema = deps.getSchema()
          const raw = deps.valueStorage()?.getItem(deps.stateKey)
          if (raw) {
            const data = JSON.parse(raw)
            if (data?.version === 1) {
              current = normalize(schema, data.values)
              if (Array.isArray(data.locks)) {
                locks.clear()
                for (const k of data.locks) {
                  if (typeof k === "string" && Object.hasOwn(schema, k)) locks.add(k)
                }
              }
              if (data.bindings && typeof data.bindings === "object") {
                bindings.clear()
                for (const [id, combo] of Object.entries(
                  data.bindings as Record<string, unknown>,
                )) {
                  if (typeof combo === "string" && deps.bindable(id)) {
                    bindings.set(id, normalizeCombo(combo))
                  }
                }
              }
              base = deps.readBase(data.base)
            }
          }
        } catch (cause) {
          error = String(cause)
        }
      }
      return current
    },
    persist() {
      try {
        deps.valueStorage()?.setItem(
          deps.stateKey,
          JSON.stringify({
            version: 1,
            values: current,
            ...(locks.size ? { locks: [...locks] } : {}),
            ...(bindings.size ? { bindings: Object.fromEntries(bindings) } : {}),
            ...(base !== NO_BASE ? { base } : {}),
          }),
        )
        error = null
      } catch (cause) {
        error = String(cause)
      }
    },
    setError(message: string) {
      error = message
    },
  }
}

export interface SyncHoldController {
  isHeld(key: string): boolean
  hold(key: string, on?: boolean): void
  markChanged(diff: Record<string, unknown>): void
  incoming(values: Record<string, unknown>, replace: boolean): Record<string, unknown>
  settle(): void
  pruneKeys(isValidKey: (key: string) => boolean): void
}

export function createSyncHold(deps: {
  readonly echoMs: number
  readonly getSchema: () => Schema
  readonly getLocked: () => Record<string, unknown>
  readonly loadCurrent: () => Record<string, unknown>
  readonly fieldKeys: () => readonly string[]
  readonly isValueKey: (key: string) => boolean
  readonly place: (values: Record<string, unknown>, replace: boolean, land: boolean) => void
  readonly onGesture?: (event: GestureEvent) => void
}): SyncHoldController {
  const echo = Math.max(0, deps.echoMs)
  const grabbed = new Set<string>()
  const changedAt = new Map<string, number>()
  const sent = new Map<string, unknown>()
  const pending = new Map<string, unknown>()
  let echoTimer: ReturnType<typeof setTimeout> | undefined

  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now())
  const isHeld = (key: string) =>
    grabbed.has(key) || (echo > 0 && now() - (changedAt.get(key) ?? -Infinity) < echo)

  function acknowledges(key: string, value: unknown): boolean {
    if (!sent.has(key)) return false
    const was = sent.get(key)
    const field = deps.getSchema()[key] as { kind?: string; step?: number } | undefined
    if (field?.kind === "knob" && typeof value === "number" && typeof was === "number")
      return Math.abs(value - was) <= (field.step ?? 0) / 2 + 1e-9
    return same(value, was)
  }

  function scheduleEcho() {
    clearTimeout(echoTimer)
    echoTimer = undefined
    if (echo <= 0 || pending.size === 0) return
    let soonest = Infinity
    const t = now()
    for (const k of pending.keys()) {
      if (grabbed.has(k)) continue
      soonest = Math.min(soonest, (changedAt.get(k) ?? -Infinity) + echo - t)
    }
    if (soonest === Infinity) return
    echoTimer = setTimeout(flush, Math.max(0, soonest) + 1)
  }

  function flush() {
    const ready: Record<string, unknown> = {}
    for (const [k, v] of pending)
      if (!isHeld(k)) {
        ready[k] = v
        pending.delete(k)
      }
    if (Object.keys(ready).length) deps.place(ready, false, false)
    scheduleEcho()
  }

  return {
    isHeld,
    hold(key, on = true) {
      if (on) {
        if (grabbed.has(key)) return
        grabbed.add(key)
        deps.onGesture?.({ key, phase: "start" })
        return
      }
      if (!grabbed.delete(key)) return
      deps.onGesture?.({ key, phase: "end" })
      flush()
    },
    markChanged(diff) {
      if (echo > 0) {
        const at = now()
        for (const k of Object.keys(diff)) {
          changedAt.set(k, at)
          sent.set(k, diff[k])
        }
        scheduleEcho()
      }
      for (const k of Object.keys(diff)) pending.delete(k)
    },
    incoming(values, replace) {
      const current = deps.loadCurrent()
      const locked = deps.getLocked()
      const out: Record<string, unknown> = {}
      for (const k of replace ? deps.fieldKeys() : Object.keys(values)) {
        if (!deps.isValueKey(k)) continue
        const target = Object.hasOwn(values, k) ? values[k] : locked[k]
        if (!grabbed.has(k) && changedAt.has(k) && acknowledges(k, target)) {
          changedAt.delete(k)
          sent.delete(k)
        }
        if (isHeld(k)) {
          pending.set(k, target)
          out[k] = current[k]
        } else {
          pending.delete(k)
          out[k] = target
        }
      }
      if (pending.size) scheduleEcho()
      return out
    },
    settle() {
      changedAt.clear()
      sent.clear()
      for (const k of [...pending.keys()]) if (!grabbed.has(k)) pending.delete(k)
      scheduleEcho()
    },
    pruneKeys(isValidKey) {
      for (const k of [...pending.keys()]) if (!isValidKey(k)) pending.delete(k)
    },
  }
}
