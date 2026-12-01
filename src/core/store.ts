import { formatCode } from "./code.js"
import { createHistoryController } from "./history.js"
import { REFRESHES, RESET_KEYS, RESHAPE, type Reshape, type ResetKeys } from "./internal.js"
import { normalizeCombo } from "./keys.js"
import { mutateValues } from "./mutate.js"
import { createStatePersistence, createSyncHold } from "./persistence.js"
import {
  baseWithoutKeys,
  buildGroupPresetsMap,
  buildPresetsForScope,
  collectFieldLabels,
  computeBaseValues,
  computeScoping,
  defaultLabelOf,
  groupsOutsideScope,
  makeBase,
  memoBySchema,
  NO_BASE,
  parseStoredBase,
  patchInScope,
  sameBase,
  validateBase,
  withinScope,
  withScope,
  type Base,
} from "./presets.js"
import { around, pick, randomValues } from "./random.js"
import {
  pushReadout,
  READOUT,
  type ReadoutPort,
  readoutState,
  type ReadoutState,
} from "./readout.js"
import {
  equal,
  hasValue,
  isReadout,
  normalize,
  normalizeField,
  pinnedKeys,
  presetFreeKeys,
  same,
  toolbarShortcut,
  type Field,
  type Schema,
  type Values,
  valueKeys,
  variantsOf,
} from "./schema.js"
import { browserStorage, storageKey } from "./storage.js"
import type {
  ChangeMeta,
  Controls,
  ControlsOptions,
  DensityMode,
  PersistMode,
  PresetRef,
  PresetScope,
  RendererMode,
  SyncOptions,
} from "./store-types.js"
import { isUnlocked, onUnlock, unlockedPanel } from "./unlock.js"
import { createVariants, type Variants } from "./variants.js"

export * from "./store-types.js"

declare const __KNOBS_DEV__: boolean
/** knobs' development build, or its source under a dev server (Vite's `import.meta.env.DEV`). */
const devBuild = (): boolean =>
  typeof __KNOBS_DEV__ !== "undefined"
    ? __KNOBS_DEV__
    : ((import.meta as { env?: { DEV?: boolean } }).env?.DEV ?? true)

/** Whether two fields draw and behave the same (a reshape keeps such a key's value). */
export function sameField(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  const ka = Object.keys(a).filter((k) => k !== "run")
  const kb = Object.keys(b).filter((k) => k !== "run")
  if (ka.length !== kb.length) return false
  return ka.every((k) => {
    const x = (a as Record<string, unknown>)[k]
    const y = (b as Record<string, unknown>)[k]
    // Predicates (`disabled`, `readOnly`) are new closures on every rebuild; they don't reshape.
    if (typeof x === "function" && typeof y === "function") return true
    return Array.isArray(x) && Array.isArray(y)
      ? x.length === y.length && x.every((v, i) => same(v, y[i]) || sameField(v, y[i]))
      : same(x, y) || (typeof x === "object" && sameField(x, y))
  })
}

export function defineControls<const S extends Schema>(
  id: string,
  input: S,
  options: ControlsOptions<S> = {},
): Controls<S> {
  if (!id.trim()) throw new Error("Controls need a stable, nonempty id.")
  let schema = Object.freeze({ ...input }) as S
  let locked = normalize(schema, {})
  const actions = Object.freeze([...(options.actions ?? [])])
  const theme = options.theme
  const appearance = options.appearance
  const density: DensityMode = options.density ?? "default"
  const renderer: RendererMode = options.renderer ?? "auto"

  const enabled = () =>
    (typeof __KNOBS_DEV__ === "undefined" ||
      __KNOBS_DEV__ ||
      Boolean(options.ship) ||
      isUnlocked()) &&
    (typeof options.enabled === "function"
      ? options.enabled()
      : (options.enabled ??
        (Boolean(options.ship) ||
          isUnlocked() ||
          (typeof location !== "undefined" &&
            ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)))))

  const storage = () => (options.storage === undefined ? browserStorage() : options.storage)
  const persistMode: PersistMode = options.persist ?? "all"
  const valueStorage = () => (persistMode === "all" ? storage() : null)
  const variantStorage = () => (persistMode === "none" ? null : storage())
  const draw = options.random ?? Math.random

  let unsubscribeUnlock: (() => void) | undefined
  const listeners = new Set<() => void>()
  let refreshes = 0
  const notify = () => {
    for (const cb of [...listeners]) cb()
  }

  const mixed = new Set<string>()
  let landing = false

  // Schema-keyed lazy derived structures via shared `memoBySchema`
  const pinned = memoBySchema(
    () => schema,
    (s) => pinnedKeys(s, options.pinned),
  )
  const presetFree = memoBySchema(
    () => schema,
    (s) => presetFreeKeys(s, pinned(), options.inPresets),
  )
  const variantsChoice = () => variantsOf(schema, (key) => presetFree().has(key))
  const scoping = memoBySchema(
    () => schema,
    (s) => computeScoping(s, options.scopedPresets, presetFree(), variantsChoice()),
  )
  const fieldLabels = memoBySchema(() => schema, collectFieldLabels)

  const within = (values: Values<S>, scope: string) =>
    withinScope(values, locked, scoping().of, scope)
  const unpinned = (values: Values<S>) => within(values, "")
  const patchIn = (values: Values<S>, scope: string) => patchInScope(values, scoping().of, scope)

  const buildPresets = (scope: string) =>
    buildPresetsForScope(schema, locked, scoping(), variantsChoice(), options, scope)
  const buildScopePresets = () =>
    new Map(scoping().named.map((scope) => [scope, buildPresets(scope)] as const))

  let presets = buildPresets("")
  let scopePresets = buildScopePresets()
  let groupPresets = buildGroupPresetsMap(schema, locked, options.groupPresets)

  const presetsIn = (scope: string) => {
    if (scope === "") return presets
    const found = scopePresets.get(scope)
    if (!found) throw new Error(`Unknown preset scope: ${scope}`)
    return found
  }

  const seedsScopes = () => scopePresets.size > 0 && Object.keys(options.presets ?? {}).length === 0

  function declaredShortcut(targetId: string): { found: boolean; combo?: string } {
    const slash = targetId.indexOf("/")
    const key = slash < 0 ? targetId : targetId.slice(0, slash)
    const field = Object.hasOwn(schema, key) ? (schema[key] as Field) : undefined
    if (field?.kind === "action" && slash < 0)
      return { found: true, ...(field.shortcut ? { combo: field.shortcut } : {}) }
    if (field?.kind === "toolbar" && slash >= 0) {
      const item = field.items.find((i) => (i.id ?? i.label) === targetId.slice(slash + 1))
      if (!item) return { found: false }
      const k = toolbarShortcut(item)?.key
      return { found: true, ...(k ? { combo: normalizeCombo(k) } : {}) }
    }
    return { found: false }
  }

  const fieldKeys = () => valueKeys(schema)
  const valueField = (k: string) => {
    const field = Object.hasOwn(schema, k) ? schema[k] : undefined
    return field && hasValue(field) ? field : undefined
  }

  const state = createStatePersistence<S>({
    stateKey: storageKey(id, "state"),
    getSchema: () => schema,
    initialLocked: locked,
    valueStorage,
    bindable: (targetId) => declaredShortcut(targetId).found,
    readBase: (raw) =>
      parseStoredBase(raw, presets, scopePresets, groupPresets, seedsScopes(), (s, vid) =>
        scopeVariants(s)
          .list()
          .some((v) => v.id === vid),
      ),
  })

  const load = () => state.load()
  function commit(next: Values<S>) {
    state.current = next
    state.persist()
    notify()
  }

  function changes(from: Values<S>, to: Values<S>) {
    const diff: Record<string, unknown> = {}
    for (const k of fieldKeys()) if (!same(from[k], to[k])) diff[k] = to[k]
    return diff as Partial<Values<S>>
  }

  function activeBase(): Base {
    load()
    const cur = state.base
    const gone = (ref: PresetRef | null | undefined, list: () => readonly { id: string }[]) =>
      ref?.kind === "variant" && !list().some((v) => v.id === ref.id)
    const preset = gone(cur.preset, () => variants.list()) ? null : cur.preset
    let sc = cur.scopes
    for (const [s, ref] of Object.entries(cur.scopes))
      if (gone(ref, () => scopeVariants(s).list())) sc = withScope(sc, s, undefined)
    if (preset !== cur.preset || sc !== cur.scopes) state.base = makeBase(preset, cur.groups, sc)
    return state.base
  }
  const hasBase = () => activeBase() !== NO_BASE

  const history = createHistoryController<S>({
    hostHistory: options.history,
    enabled,
    loadCurrent: load,
    getCommitted: () => state.current,
    activeBase,
    applyStep(to, source) {
      const before = load()
      const diff = changes(before, to.values)
      state.base = validateBase(to.base, presets, scopePresets, groupPresets)
      syncHold.markChanged(diff as Record<string, unknown>)
      commit(to.values)
      if (Object.keys(diff).length) options.onChange?.(diff, to.values, { source })
    },
    changes,
    onChange: options.onChange,
    notify,
  })

  function get(): Values<S> {
    if (!enabled()) return locked
    return history.comparing ?? load()
  }

  let baseCache:
    | {
        base: Base
        schema: S
        presets: unknown
        scopePresets: unknown
        groupPresets: unknown
        variants: readonly unknown[]
        values: Values<S>
      }
    | undefined

  function baseValues(): Values<S> {
    if (!enabled()) return locked
    const b = activeBase()
    if (b === NO_BASE) return locked
    const lists = [
      b.preset?.kind === "variant" ? variants.list() : null,
      ...Object.entries(b.scopes).map(([s, ref]) =>
        ref.kind === "variant" ? scopeVariants(s).list() : null,
      ),
    ]
    const c = baseCache
    if (
      c &&
      c.base === b &&
      c.schema === schema &&
      c.presets === presets &&
      c.scopePresets === scopePresets &&
      c.groupPresets === groupPresets &&
      c.variants.length === lists.length &&
      c.variants.every((l, i) => l === lists[i])
    )
      return c.values
    const values = computeBaseValues(
      b,
      schema,
      locked,
      scoping().of,
      presetsIn,
      groupPresets,
      lists,
    )
    baseCache = { base: b, schema, presets, scopePresets, groupPresets, variants: lists, values }
    return values
  }

  const covered = (key: string) => {
    const b = activeBase()
    const group = (schema[key] as Field | undefined)?.group
    if (group !== undefined && Object.hasOwn(b.groups, group)) return true
    const scope = scoping().of.get(key)
    if (scope === undefined) return false
    return scope === "" ? b.preset !== null : Object.hasOwn(b.scopes, scope)
  }

  const flag = (k: string, name: "disabled" | "readOnly") => {
    const v = valueField(k)?.[name]
    return typeof v === "function" ? Boolean(v(get())) : Boolean(v)
  }
  const blocked = (k: string) => flag(k, "disabled") || flag(k, "readOnly")
  const rollable = (k: string) => {
    const field = valueField(k)
    return Boolean(
      field &&
        !state.locks.has(k) &&
        field.random !== false &&
        !blocked(k) &&
        (!options.tunable || options.tunable(k as keyof S & string, get())),
    )
  }
  const pool = (keys?: readonly string[]) => {
    load()
    return (keys ?? fieldKeys()).filter(rollable)
  }

  function applyPatch(baseSnap: Values<S>, previous: Values<S>, patch: Partial<Values<S>>) {
    const out: Record<string, unknown> = { ...baseSnap }
    const diff: Record<string, unknown> = {}
    let changed = false
    if (baseSnap === previous) {
      for (const k of Object.keys(patch)) {
        const field = valueField(k)
        if (!field) continue
        const raw = (patch as Record<string, unknown>)[k]
        const val = raw === undefined ? previous[k] : normalizeField(field, raw)
        if (!same(previous[k], val)) {
          out[k] = val
          diff[k] = val
          changed = true
        }
      }
      return changed ? { next: Object.freeze(out) as Values<S>, diff } : null
    }
    for (const k of Object.keys(patch)) {
      const field = valueField(k)
      if (!field) continue
      const raw = (patch as Record<string, unknown>)[k]
      const val = raw === undefined ? baseSnap[k] : normalizeField(field, raw)
      out[k] = same(previous[k], val) ? previous[k] : val
    }
    for (const k of fieldKeys()) {
      if (!same(previous[k], out[k])) {
        diff[k] = out[k]
        changed = true
      } else {
        out[k] = previous[k]
      }
    }
    return changed ? { next: Object.freeze(out) as Values<S>, diff } : null
  }

  function place(values: Record<string, unknown>, replace: boolean, land: boolean) {
    const previous = load()
    const snap = replace ? locked : previous
    const applied = applyPatch(snap, previous, values as Partial<Values<S>>)
    if (!applied) return
    landing = land
    try {
      commit(applied.next)
      options.onChange?.(applied.diff as Partial<Values<S>>, applied.next, { source: "remote" })
    } finally {
      landing = false
    }
  }

  const syncHold = createSyncHold({
    echoMs: options.echo ?? 0,
    getSchema: () => schema,
    getLocked: () => locked as Record<string, unknown>,
    loadCurrent: () => load() as Record<string, unknown>,
    fieldKeys,
    isValueKey: (k) => Boolean(valueField(k)),
    place,
    onGesture: options.onGesture,
  })

  type WriteOptions = Partial<ChangeMeta>
  function set(patch: Partial<Values<S>>, setOpts?: WriteOptions) {
    const source = setOpts?.source
    if (options.constrain && (source === "randomize" || source === "mutate")) {
      const previous = load()
      const rolled = applyPatch(previous, previous, patch)
      const fix = rolled && options.constrain(rolled.next, Object.keys(patch))
      const kept = fix ? Object.entries(fix).filter(([k]) => rollable(k)) : []
      if (kept.length) patch = { ...patch, ...Object.fromEntries(kept) } as Partial<Values<S>>
    }
    write(patch, setOpts)
  }

  function write(patch: Partial<Values<S>>, setOpts?: WriteOptions, nextBase?: Base) {
    if (!enabled()) return
    history.release()
    const previous = load()
    const was = activeBase()
    const moves = nextBase !== undefined && !sameBase(nextBase, was)
    const forced = mixed.size ? Object.keys(patch).filter((k) => mixed.has(k) && valueField(k)) : []
    for (const k of forced) mixed.delete(k)
    const applied = applyPatch(previous, previous, patch) ?? {
      next: previous,
      diff: {} as Record<string, unknown>,
    }
    const { next, diff } = applied
    for (const k of forced) if (!(k in diff)) diff[k] = next[k]
    const changed = Object.keys(diff).length > 0
    if (!changed && !moves) return
    if (next === previous && !moves) {
      notify()
      options.onChange?.(diff as Partial<Values<S>>, next, {
        source: setOpts?.source ?? "local",
        ...(setOpts?.key ? { key: setOpts.key } : {}),
      })
      return
    }
    history.record({ values: previous, base: was }, setOpts?.coalesce)
    if (moves) state.base = nextBase
    syncHold.markChanged(diff)
    commit(next)
    if (!changed) return
    options.onChange?.(diff as Partial<Values<S>>, next, {
      source: setOpts?.source ?? "local",
      ...(setOpts?.coalesce ? { coalesce: true } : {}),
      ...(setOpts?.key ? { key: setOpts.key } : {}),
      ...(setOpts?.group ? { group: setOpts.group } : {}),
      ...(setOpts?.base ? { base: true } : {}),
    })
  }

  function replaceMixed(keys: readonly string[] | undefined) {
    if (!keys) return false
    const next = new Set(keys.filter((k) => valueField(k)))
    if (next.size === mixed.size && [...next].every((k) => mixed.has(k))) return false
    mixed.clear()
    for (const k of next) mixed.add(k)
    return true
  }

  function announce(land: boolean) {
    landing = land
    try {
      notify()
    } finally {
      landing = false
    }
  }

  function settle() {
    history.clear()
    syncHold.settle()
  }

  function sync(values: Partial<Values<S>>, syncOpts?: SyncOptions) {
    if (!enabled()) return
    history.release()
    const land = Boolean(syncOpts?.land)
    if (land) settle()
    const before = state.current
    const remixed = replaceMixed(syncOpts?.mixed)
    place(
      syncHold.incoming(values as Record<string, unknown>, Boolean(syncOpts?.replace)),
      false,
      land,
    )
    if ((land || remixed) && state.current === before) announce(land)
  }

  const reshape: Reshape = (next, values, reshapeOpts) => {
    if (!enabled()) return
    history.release()
    const before = schema
    const changed =
      Object.keys(before).length !== Object.keys(next).length ||
      Object.keys(next).some((k) => !sameField(before[k], next[k]))
    const land = Boolean(reshapeOpts?.land)
    const fresh =
      !changed &&
      Object.keys(next).some((k) => {
        const a = before[k] as unknown as Record<string, unknown>
        const b = next[k] as unknown as Record<string, unknown>
        return Object.keys(b).some((p) => typeof b[p] === "function" && a[p] !== b[p])
      })
    if (fresh) schema = Object.freeze({ ...next }) as S
    if (changed) {
      const previous = load() as Record<string, unknown>
      schema = Object.freeze({ ...next }) as S
      locked = normalize(schema, {})
      presets = buildPresets("")
      scopePresets = buildScopePresets()
      groupPresets = buildGroupPresetsMap(schema, locked, options.groupPresets)
      state.base = validateBase(state.base, presets, scopePresets, groupPresets)
      for (const k of [...state.locks]) if (!valueField(k)) state.locks.delete(k)
      syncHold.pruneKeys((k) => Boolean(valueField(k)))
      for (const k of [...mixed]) if (!valueField(k)) mixed.delete(k)
      const kept: Record<string, unknown> = {}
      for (const k of fieldKeys()) kept[k] = Object.hasOwn(previous, k) ? previous[k] : locked[k]
      state.current = normalize(schema, kept)
    }
    if (land) settle()
    else if (changed) history.clear()
    const remixed = replaceMixed(reshapeOpts?.mixed)
    const target = syncHold.incoming(values as Record<string, unknown>, true)
    const before2 = state.current
    place(target, false, land)
    if (state.current === before2 && (changed || fresh || land || remixed)) announce(land)
  }

  const readouts = new Map<string, { shape: string; state: ReadoutState }>()
  const readoutListeners = new Set<(key: string) => void>()
  const readoutOf = (key: string) => {
    const field = Object.hasOwn(schema, key) ? (schema[key] as Field) : undefined
    if (!field || !isReadout(field)) return undefined
    const shape = `${field.kind}\u0000${"history" in field ? field.history : ""}\u0000${
      field.kind === "graph" ? field.series.map((s) => s.id).join("\u0000") : ""
    }\u0000${field.kind === "log" ? field.max : ""}`
    let entry = readouts.get(key)
    if (!entry || entry.shape !== shape) {
      entry = { shape, state: readoutState(field) }
      readouts.set(key, entry)
    }
    return { field, state: entry.state }
  }
  const readoutPort: ReadoutPort = {
    state: (key) => readoutOf(key)?.state,
    listen(cb) {
      readoutListeners.add(cb)
      return () => readoutListeners.delete(cb)
    },
  }

  const variants = createVariants(
    () => schema,
    id,
    storageKey(id, "variants"),
    variantStorage,
    () => unpinned(get()),
    (v, variant, coalesce) =>
      write(
        patchIn(v, ""),
        { source: "variant", coalesce },
        makeBase(Object.freeze({ kind: "variant", id: variant }), {}, activeBase().scopes),
      ),
    notify,
    enabled,
  )

  const scopeVariantsMade = new Map<string, Variants<Values<S>>>()
  function scopeVariants(scope: string): Variants<Values<S>> {
    let made = scopeVariantsMade.get(scope)
    if (made) return made
    made = createVariants(
      () => schema,
      id,
      storageKey(id, `variants:${scope}`),
      variantStorage,
      () => within(get(), scope),
      (v, variant, coalesce) => {
        const b = activeBase()
        write(
          patchIn(v, scope),
          { source: "variant", coalesce },
          makeBase(
            b.preset,
            groupsOutsideScope(b.groups, groupPresets, scoping().of, scope),
            withScope(b.scopes, scope, Object.freeze({ kind: "variant", id: variant })),
          ),
        )
      },
      notify,
      enabled,
      () =>
        !seedsScopes()
          ? []
          : variants.list().flatMap((v) => {
              const values = within(normalize(schema, v.values), scope)
              return equal(values, locked) ? [] : [{ ...v, values }]
            }),
    )
    scopeVariantsMade.set(scope, made)
    return made
  }

  const scopes = memoBySchema(
    () => scopePresets,
    (sp): Readonly<Record<string, PresetScope<Values<S>>>> => {
      const of = scoping().of
      return Object.freeze(
        Object.fromEntries(
          [...sp].map(([scope, list]) => [
            scope,
            Object.freeze({
              id: scope,
              keys: Object.freeze([...of].flatMap(([k, s]) => (s === scope ? [k] : []))),
              presets: list,
              variants: scopeVariants(scope),
            }),
          ]),
        ),
      )
    },
  )

  const resettable = (keys?: readonly string[]) =>
    (keys ?? fieldKeys()).filter((k) => valueField(k) && !blocked(k))
  function offBase(keys: readonly string[]) {
    if (!hasBase()) return false
    const cur = load()
    const b = baseValues()
    return keys.some((k) => !same(cur[k], b[k]))
  }
  function toBase(keys: readonly string[], meta: { key?: string; group?: string }) {
    const b = baseValues()
    const patch = Object.fromEntries(keys.map((k) => [k, b[k]])) as Partial<Values<S>>
    write(patch, { source: "reset", base: true, ...meta })
  }
  function toDefaults(keys: readonly string[], nextBase: Base | undefined) {
    const patch: Record<string, unknown> = {}
    for (const k of keys) patch[k] = locked[k]
    write(patch as Partial<Values<S>>, { source: "reset" }, nextBase)
    const resetKeys = (options as { [RESET_KEYS]?: ResetKeys })[RESET_KEYS]
    if (resetKeys) resetKeys(Object.keys(patch))
    else for (const key of Object.keys(patch)) options.onReset?.({ key })
  }

  function live<M, H>(
    loadMod: () => Promise<M> | undefined,
    make: (module: M) => H,
    unmake: (handle: H) => void,
  ): () => void {
    let disposed = false
    let loading = false
    let handle: H | undefined
    const syncLive = () => {
      if (disposed) return
      if (!enabled()) {
        if (handle !== undefined) unmake(handle)
        handle = undefined
        return
      }
      if (handle !== undefined || loading) return
      const pending = loadMod()
      if (!pending) return
      loading = true
      void pending
        .then((module) => {
          loading = false
          if (!disposed && enabled() && handle === undefined) handle = make(module)
        })
        .catch((cause) => {
          loading = false
          state.setError(String(cause))
          notify()
        })
    }
    syncLive()
    const off = onUnlock(syncLive)
    return () => {
      disposed = true
      off()
      if (handle !== undefined) unmake(handle)
      handle = undefined
    }
  }

  const controls: Controls<S> & {
    [RESHAPE]: Reshape
    [READOUT]: ReadoutPort
    readonly [REFRESHES]: number
  } = {
    id,
    get schema() {
      return schema
    },
    get locked() {
      return locked
    },
    get presets() {
      return presets
    },
    get scopes() {
      return scopes()
    },
    scopeOf: (key) => scoping().of.get(key),
    actions,
    theme,
    appearance,
    density,
    renderer,
    keys: options.keys,
    marks: options.marks !== false,
    chip: Object.freeze({
      ...options.chip,
      reveal: options.chip?.reveal ?? (devBuild() || !options.ship ? "hover" : "shortcut"),
      shortcut: options.chip?.shortcut ?? "Alt+Shift+D",
    }),
    toggleKey: options.toggleKey ?? (options.ship ? false : "`"),
    groupPresetDisplay: options.groupPresetDisplay ?? "auto",
    groupLabel: (group) => options.groupLabels?.[group] ?? fieldLabels().group.get(group),
    sectionLabel: (section) =>
      options.sectionLabels?.[section] ?? fieldLabels().section.get(section),
    groupDescription: (group) =>
      options.groupDescriptions?.[group] ?? fieldLabels().groupText.get(group),
    sectionDescription: (section) =>
      options.sectionDescriptions?.[section] ?? fieldLabels().sectionText.get(section),
    groupFolded: options.groupFolded,
    sectionFolded: options.sectionFolded,
    presetLabel: (presetId, scope = "") => {
      const v = scoping().variants === scope ? variantsChoice() : undefined
      const option = presetId === "default" ? v?.field.value : presetId
      return (
        options.presetLabels?.[presetId] ??
        (presetId === "default" ? defaultLabelOf(options.defaultLabel, scope) : undefined) ??
        (v && option !== undefined && v.field.options.includes(option)
          ? (v.field.labels?.[option] ?? option)
          : presetId)
      )
    },
    isPinned: (key) => pinned().has(key),
    inPresets: (key) => !presetFree().has(key),
    get,
    set,
    sync,
    get enabled() {
      return enabled()
    },
    get storage() {
      return storage()
    },
    get error() {
      return state.error
    },
    get canUndo() {
      return history.canUndo
    },
    get canRedo() {
      return history.canRedo
    },
    persist: persistMode,
    get comparing() {
      return history.comparing !== null
    },
    get landing() {
      return landing
    },
    [RESHAPE]: reshape,
    [READOUT]: readoutPort,
    watch(key, value) {
      const found = readoutOf(key)
      if (!found) return
      pushReadout(found.field, found.state, value)
      for (const cb of readoutListeners) cb(key)
    },
    watched(key) {
      const st = readouts.get(key)?.state
      return st && st.seq > 0 ? st.value : undefined
    },
    hold(key, on = true) {
      syncHold.hold(key, on)
    },
    isHeld: (key) => syncHold.isHeld(key),
    action(key, item) {
      const field = schema[key]
      if (field?.kind === "toolbar") {
        const found = field.items.find((i) => (i.id ?? i.label) === item)
        if (!found) throw new Error(`Unknown toolbar item: ${key} ${item}`)
        if (found.disabled) return
        found.run?.()
        options.onAction?.(found.id ?? found.label)
        return
      }
      if (!field || field.kind !== "action") throw new Error(`Unknown action: ${key}`)
      field.run?.()
      options.onAction?.(key)
    },
    undo: () => history.undo(),
    redo: () => history.redo(),
    getServerSnapshot: () => locked,
    subscribe(cb) {
      listeners.add(cb)
      history.ensureHostSubscription()
      unsubscribeUnlock ??= onUnlock(notify)
      return () => {
        listeners.delete(cb)
        if (listeners.size) return
        history.clearHostSubscription()
        unsubscribeUnlock?.()
        unsubscribeUnlock = undefined
      }
    },
    reset(keys) {
      if (!enabled()) return
      const open = resettable(keys)
      if (offBase(open)) return toBase(open, {})
      const skipped = fieldKeys().some(blocked)
      if (!keys && !skipped) {
        write(locked, { source: "reset" }, NO_BASE)
        options.onReset?.({})
        return
      }
      toDefaults(open, keys ? baseWithoutKeys(activeBase(), schema, scoping().of, keys) : NO_BASE)
    },
    resetKey(key) {
      if (!enabled()) return
      if (!valueField(key)) throw new Error(`Unknown control key: ${key}`)
      if (blocked(key)) return
      if (offBase([key])) return toBase([key], { key })
      set({ [key]: locked[key] } as Partial<Values<S>>, { source: "reset", key })
      options.onReset?.({ key })
    },
    resetGroup(group) {
      if (!enabled()) return
      const keys = Object.keys(schema).filter(
        (k) => schema[k]!.group === group && hasValue(schema[k]!),
      )
      const open = keys.filter((k) => !blocked(k))
      const b = activeBase()
      const index = b.groups[group]
      if (offBase(open)) {
        toBase(open, { group })
        const preset = index === undefined ? undefined : groupPresets[group]?.[index]
        if (preset && index !== undefined) options.onPreset?.({ group, index, name: preset.name })
        return
      }
      const { [group]: _, ...others } = b.groups
      const forget =
        index === undefined && b.scopes[group] === undefined
          ? undefined
          : makeBase(b.preset, others, withScope(b.scopes, group, undefined))
      if (open.length < keys.length) return toDefaults(open, forget)
      const patch: Record<string, unknown> = {}
      for (const k of keys) patch[k] = locked[k]
      write(patch as Partial<Values<S>>, { source: "reset", group }, forget)
      options.onReset?.({ group })
    },
    isModified(key) {
      const cur = get()
      const b = baseValues()
      if (key !== undefined) return !same(cur[key], b[key])
      return !equal(cur, b)
    },
    canReset(keys) {
      if (!enabled()) return false
      const cur = get()
      const b = baseValues()
      return (
        resettable(keys).some((k) => !same(cur[k], b[k]) || !same(cur[k], locked[k])) ||
        (!keys && hasBase())
      )
    },
    modified() {
      const cur = get()
      const out: Record<string, unknown> = {}
      for (const k of fieldKeys()) {
        if (!same(cur[k], locked[k])) out[k] = cur[k]
      }
      return Object.freeze(out) as Partial<Values<S>>
    },
    randomize(keys) {
      if (!enabled()) return
      const chosen = pool(keys)
      if (chosen.length === 0) return
      if (!hasBase()) {
        const sub = Object.fromEntries(chosen.map((k) => [k, schema[k]])) as Schema
        set(randomValues(sub, draw) as Partial<Values<S>>, { source: "randomize" })
        return
      }
      const b = baseValues()
      const patch: Record<string, unknown> = {}
      for (const k of chosen) {
        const field = valueField(k)!
        patch[k] = covered(k) ? around(field, b[k], draw) : pick(field, draw)
      }
      set(patch as Partial<Values<S>>, { source: "randomize" })
    },
    mutate(keys) {
      if (!enabled()) return
      history.release()
      const chosen = pool(keys)
      if (chosen.length === 0) return
      set(mutateValues(schema, load(), chosen, draw) as Partial<Values<S>>, { source: "mutate" })
    },
    lock(keys, on = true) {
      if (!enabled()) return
      load()
      let changed = false
      for (const key of typeof keys === "string" ? [keys] : keys) {
        if (!valueField(key)) throw new Error(`Unknown control key: ${key}`)
        if (state.locks.has(key) === on) continue
        if (on) state.locks.add(key)
        else state.locks.delete(key)
        changed = true
      }
      if (!changed) return
      state.persist()
      notify()
    },
    unlock(keys) {
      controls.lock(keys, false)
    },
    isLocked(key) {
      if (!enabled()) return false
      load()
      return state.locks.has(key)
    },
    shortcut(key, item) {
      const targetId = item === undefined ? key : `${key}/${item}`
      const declared = declaredShortcut(targetId)
      if (!declared.found) return undefined
      if (enabled()) load()
      const bound = enabled() ? state.bindings.get(targetId) : undefined
      return bound ?? declared.combo
    },
    rebind(key, combo, item) {
      const targetId = item === undefined ? key : `${key}/${item}`
      const declared = declaredShortcut(targetId)
      if (!declared.found) throw new Error(`Not an action or toolbar button: ${targetId}`)
      if (!enabled()) return
      load()
      const next = combo === undefined ? undefined : normalizeCombo(combo)
      if (combo !== undefined && combo.trim() && !next)
        throw new Error(`Not a key combination: ${combo}`)
      const was = state.bindings.get(targetId)
      if (next === undefined || next === (declared.combo ?? "")) state.bindings.delete(targetId)
      else state.bindings.set(targetId, next)
      if (state.bindings.get(targetId) === was) return
      state.persist()
      notify()
    },
    canRoll(key) {
      if (!enabled()) return false
      load()
      return rollable(key)
    },
    isDisabled: (key) => flag(key, "disabled"),
    isReadOnly: (key) => flag(key, "readOnly"),
    refresh() {
      refreshes++
      notify()
    },
    get [REFRESHES]() {
      return refreshes
    },
    setMixed(keys, on = true) {
      let changed = false
      for (const key of typeof keys === "string" ? [keys] : keys) {
        if (!valueField(key) || mixed.has(key) === on) continue
        if (on) mixed.add(key)
        else mixed.delete(key)
        changed = true
      }
      if (changed) notify()
    },
    isMixed: (key) => mixed.has(key),
    compare(hold = true) {
      history.compare(hold)
    },
    endCompare() {
      history.release()
    },
    preset(presetId, presetOptions) {
      const scope = presetOptions?.scope ?? ""
      const list = presetsIn(scope)
      if (!Object.hasOwn(list, presetId)) throw new Error(`Unknown preset: ${presetId}`)
      const b = activeBase()
      const ref =
        presetId === "default"
          ? undefined
          : Object.freeze({ kind: "preset" as const, id: presetId })
      write(
        patchIn(list[presetId]!, scope),
        { source: "preset", coalesce: presetOptions?.coalesce },
        scope === ""
          ? makeBase(ref ?? null, {}, b.scopes)
          : makeBase(
              b.preset,
              groupsOutsideScope(b.groups, groupPresets, scoping().of, scope),
              withScope(b.scopes, scope, ref),
            ),
      )
    },
    matchingPreset: (scope = "") => {
      const list = presetsIn(scope)
      const cur = within(get(), scope)
      return Object.keys(list).find((presetId) => equal(cur, list[presetId])) ?? "custom"
    },
    get groupPresets() {
      return groupPresets
    },
    groupPreset(group, index, presetOptions) {
      const preset = groupPresets[group]?.[index]
      if (!preset) throw new Error(`Unknown preset ${index + 1} for group ${group}`)
      if (!enabled()) return
      const b = activeBase()
      write(
        preset.values,
        { source: "preset", group, coalesce: presetOptions?.coalesce },
        makeBase(b.preset, { ...b.groups, [group]: index }, b.scopes),
      )
      options.onPreset?.({ group, index, name: preset.name })
    },
    activePreset(scope) {
      if (!enabled()) return null
      const b = activeBase()
      return scope ? (b.scopes[scope] ?? null) : b.preset
    },
    activeGroupPreset(group) {
      if (!enabled()) return -1
      return activeBase().groups[group] ?? -1
    },
    baseValues,
    matchingGroupPreset(group) {
      const cur = get() as Record<string, unknown>
      return (groupPresets[group] ?? []).findIndex((p) =>
        Object.entries(p.values).every(([k, v]) => same(cur[k], v)),
      )
    },
    code: (format, values) => formatCode(values ?? get(), format),
    variants,
    attach(element, chip) {
      const loadMod = options.ship
        ? () => options.ship!().then((m) => m.attach)
        : typeof __KNOBS_DEV__ === "undefined" || __KNOBS_DEV__
          ? () => import("../panel/attach.js").then((m) => m.attach)
          : () => unlockedPanel()?.().then((m) => m.attach)
      return live(
        loadMod,
        (attach) => attach(controls, element, chip),
        (detach) => detach(),
      )
    },
    mount(container, mountOptions) {
      const loadMod = options.ship
        ? () => options.ship!().then((m) => m.mountPanel)
        : typeof __KNOBS_DEV__ === "undefined" || __KNOBS_DEV__
          ? () => import("../panel/panel.js").then((m) => m.mountPanel)
          : () => unlockedPanel()?.().then((m) => m.mountPanel)
      return live(
        loadMod,
        (mountPanel) => {
          const panel = mountPanel(controls, container, mountOptions)
          mountOptions?.onReady?.(panel)
          return panel
        },
        (panel) => panel.dispose(),
      )
    },
  }
  return Object.freeze(controls)
}
